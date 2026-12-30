<?php

declare(strict_types=1);

namespace App\Tests\Messenger;

use MyDashboard\Shared\Message\ResourceShared;
use MyDashboard\Shared\Message\UserInvited;
use MyDashboard\Shared\Messenger\AllowListedMessageSerializer;
use MyDashboard\Shared\RequestId\RequestIdStamp;
use PHPUnit\Framework\Attributes\DataProvider;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Messenger\Envelope;
use Symfony\Component\Messenger\Exception\MessageDecodingFailedException;
use Symfony\Component\Messenger\Exception\UnrecoverableExceptionInterface;
use Symfony\Component\Messenger\MessageBusInterface;
use Symfony\Component\Messenger\Stamp\DelayStamp;
use Symfony\Component\Messenger\Stamp\ErrorDetailsStamp;
use Symfony\Component\Messenger\Stamp\ReceivedStamp;
use Symfony\Component\Messenger\Stamp\RedeliveryStamp;
use Symfony\Component\Messenger\Stamp\SentToFailureTransportStamp;
use Symfony\Component\Serializer\SerializerInterface;

/**
 * SEC-10 contract: Messenger messages are JSON, the message class and stamps are allow-listed and a PHP-serialized
 * object (`O:...`) never gets instantiated.
 */
final class AllowListedMessageSerializerTest extends KernelTestCase
{
    private const ALLOWED = [ResourceShared::class, UserInvited::class];

    private function serializer(bool $legacy = false): AllowListedMessageSerializer
    {
        self::bootKernel();
        /** @var SerializerInterface $inner */
        $inner = static::getContainer()->get('serializer');

        return new AllowListedMessageSerializer($inner, self::ALLOWED, $legacy);
    }

    /** @return iterable<string, array{object}> */
    public static function messages(): iterable
    {
        yield 'ResourceShared' => [new ResourceShared('note', '42', 'Plan', 'user-a', 'user-b', 'inst-1')];
        yield 'UserInvited' => [new UserInvited('u1', 'u@example.test', 'ref-1', 'https://app.example.test/set-password/x', ['userId' => 'a', 'email' => 'a@example.test', 'firstName' => 'A', 'lastName' => 'B'], 'inst-1')];
    }

    #[DataProvider('messages')]
    public function testRoundTripIsJsonAndLossless(object $message): void
    {
        $serializer = $this->serializer();

        $encoded = $serializer->encode(new Envelope($message));

        self::assertSame($message::class, $encoded['headers']['type']);
        self::assertStringStartsWith('{', $encoded['body']);
        self::assertIsArray(json_decode($encoded['body'], true, flags: \JSON_THROW_ON_ERROR));

        $decoded = $serializer->decode($encoded)->getMessage();

        self::assertEquals($message, $decoded);
    }

    public function testRetryAndFailureStampsSurviveARoundTrip(): void
    {
        $serializer = $this->serializer();
        $envelope = new Envelope(
            new ResourceShared('note', '42', 'Plan', 'user-a', 'user-b', null),
            [
                new RequestIdStamp('req-12345678'),
                new RedeliveryStamp(2),
                new DelayStamp(4000),
                new SentToFailureTransportStamp('async'),
                ErrorDetailsStamp::create(new \RuntimeException('boom')),
            ],
        );

        $decoded = $serializer->decode($serializer->encode($envelope));

        self::assertSame('req-12345678', $decoded->last(RequestIdStamp::class)?->requestId);
        self::assertSame(2, $decoded->last(RedeliveryStamp::class)?->getRetryCount());
        self::assertSame(4000, $decoded->last(DelayStamp::class)?->getDelay());
        self::assertSame('async', $decoded->last(SentToFailureTransportStamp::class)?->getOriginalReceiverName());
        self::assertSame('boom', $decoded->last(ErrorDetailsStamp::class)?->getExceptionMessage());
    }

    public function testUnknownMessageClassIsRejected(): void
    {
        $this->expectException(MessageDecodingFailedException::class);

        $this->serializer()->decode(['body' => '{}', 'headers' => ['type' => \ArrayObject::class]]);
    }

    public function testClassThatIsNotAMessageIsRejectedEvenWithValidJson(): void
    {
        $this->expectException(MessageDecodingFailedException::class);

        $this->serializer()->decode(['body' => '{"storage":[]}', 'headers' => ['type' => \SplObjectStorage::class]]);
    }

    public function testPhpSerializedBodyBehindATypeHeaderIsRejected(): void
    {
        $this->expectException(MessageDecodingFailedException::class);

        $this->serializer()->decode([
            'body' => serialize(new WakeupSentinel()),
            'headers' => ['type' => ResourceShared::class],
        ]);
    }

    public function testPhpSerializedEnvelopeIsRejectedByDefault(): void
    {
        WakeupSentinel::$woken = false;
        $payload = addslashes(serialize(new Envelope(new ResourceShared('note', '1', 'n', 'a', 'b', null))));

        try {
            $this->serializer()->decode(['body' => $payload, 'headers' => []]);
            self::fail('A PHP-serialized message must be rejected when legacy reading is off.');
        } catch (MessageDecodingFailedException) {
            self::assertFalse(WakeupSentinel::$woken);
        }
    }

    public function testUnknownStampHeaderIsDroppedNotInstantiated(): void
    {
        $serializer = $this->serializer();
        $encoded = $serializer->encode(new Envelope(new ResourceShared('note', '1', 'n', 'a', 'b', null)));
        $encoded['headers']['X-Message-Stamp-' . \ArrayObject::class] = '[{"storage":[]}]';

        $decoded = $serializer->decode($encoded);

        self::assertArrayNotHasKey(\ArrayObject::class, $decoded->all());
    }

    public function testBodyWithoutRequiredFieldsIsRejected(): void
    {
        $this->expectException(MessageDecodingFailedException::class);

        $this->serializer()->decode(['body' => '{}', 'headers' => ['type' => ResourceShared::class]]);
    }

    public function testEmptyBodyIsRejected(): void
    {
        $this->expectException(MessageDecodingFailedException::class);

        $this->serializer()->decode(['body' => '', 'headers' => ['type' => ResourceShared::class]]);
    }

    public function testLegacyModeReadsAKnownQueuedMessage(): void
    {
        $message = new ResourceShared('note', '42', 'Plan', 'user-a', 'user-b', null);
        $payload = addslashes(serialize(new Envelope($message, [new RedeliveryStamp(1)])));

        $decoded = $this->serializer(true)->decode(['body' => $payload, 'headers' => []]);

        self::assertEquals($message, $decoded->getMessage());
        self::assertSame(1, $decoded->last(RedeliveryStamp::class)?->getRetryCount());
    }

    public function testLegacyModeStillRejectsGadgetClassesAndUnknownMessages(): void
    {
        WakeupSentinel::$woken = false;

        foreach ([new WakeupSentinel(), new Envelope(new WakeupSentinel()), new Envelope(new \ArrayObject())] as $object) {
            try {
                $this->serializer(true)->decode(['body' => addslashes(serialize($object)), 'headers' => []]);
                self::fail('A class outside the allow-list must be rejected in legacy mode.');
            } catch (MessageDecodingFailedException) {
                self::assertFalse(WakeupSentinel::$woken, 'unserialize() must not instantiate classes outside the allow-list.');
            }
        }
    }

    public function testLegacyModeRejectsAForbiddenClassInsideATypedProperty(): void
    {
        $payload = serialize(new Envelope(new ResourceShared('note', '42', 'Plan', 'user-a', 'user-b', null), [new RedeliveryStamp(1, new \DateTime())]));

        $this->expectException(MessageDecodingFailedException::class);

        $this->serializer(true)->decode(['body' => addslashes($payload), 'headers' => []]);
    }

    /** What the receiver hands to the worker for a rejected message: the failure must skip the retries. */
    public function testRejectedMessageIsNotRetried(): void
    {
        self::bootKernel();
        $bus = static::getContainer()->get(MessageBusInterface::class);
        foreach ([['type' => \ArrayObject::class], ['type' => ResourceShared::class], []] as $headers) {
            $envelope = MessageDecodingFailedException::wrap(['body' => '{}', 'headers' => $headers], 'rejected')->with(new ReceivedStamp('async'));
            try {
                $bus->dispatch($envelope);
                self::fail('A rejected message must not be handled.');
            } catch (UnrecoverableExceptionInterface $e) {
                self::assertStringNotContainsString('{}', $e->getMessage());
            }
        }
    }

    public function testLegacyModeRejectsAnEnvelopeWithoutItsProperties(): void
    {
        $body = addslashes(sprintf('O:%d:"%s":0:{}', strlen(Envelope::class), Envelope::class));

        $this->expectException(MessageDecodingFailedException::class);
        $this->serializer(true)->decode(['body' => $body]);
    }

    public function testLegacyModeStillReadsJson(): void
    {
        $serializer = $this->serializer(true);
        $message = new ResourceShared('note', '42', 'Plan', 'user-a', 'user-b', null);

        self::assertEquals($message, $serializer->decode($serializer->encode(new Envelope($message)))->getMessage());
    }
}
