<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Messenger;

use MyDashboard\Shared\Message\RequestAccessNotificationMessage;
use MyDashboard\Shared\RequestId\RequestIdStamp;
use Symfony\Component\ErrorHandler\Exception\FlattenException;
use Symfony\Component\Messenger\Envelope;
use Symfony\Component\Messenger\Exception\MessageDecodingFailedException;
use Symfony\Component\Messenger\Stamp\BusNameStamp;
use Symfony\Component\Messenger\Stamp\DelayStamp;
use Symfony\Component\Messenger\Stamp\ErrorDetailsStamp;
use Symfony\Component\Messenger\Stamp\RedeliveryStamp;
use Symfony\Component\Messenger\Stamp\SentStamp;
use Symfony\Component\Messenger\Stamp\SentToFailureTransportStamp;
use Symfony\Component\Messenger\Stamp\TransportMessageIdStamp;
use Symfony\Component\Messenger\Transport\Serialization\Serializer;
use Symfony\Component\Serializer\SerializerInterface as SymfonySerializerInterface;

/**
 * JSON serializer for Messenger transports (AMQP `async`, Doctrine `failed`), SEC-10.
 *
 * Replaces Messenger's native PHP serializer, whose decode() calls unserialize() on whatever a publisher put
 * on the queue (object injection / gadget chains for anyone who can publish to the broker). Differences:
 *  - encode(): always JSON (the parent implementation, symfony/serializer);
 *  - decode(): the message class (`type` header) must be in an explicit allow-list, every stamp header must name
 *    an allowed stamp class (others are dropped), the body must be a JSON object; anything else is rejected
 *    with MessageDecodingFailedException (Messenger rejects such a message without retrying it);
 *  - a body that is not JSON (PHP-serialized, queued by a release that still used the native serializer) is
 *    rejected unless $acceptLegacyPhp is on. That switch exists only for the rollout (docs/deploy.md): the
 *    legacy path calls unserialize() with `allowed_classes` limited to the envelope, the known messages and the
 *    stamps below, and rejects the result if any class was not allowed (__PHP_Incomplete_Class).
 */
class AllowListedMessageSerializer extends Serializer
{
    /** Stamps that may travel with a message (retry/failure bookkeeping + correlation ID). */
    public const ALLOWED_STAMPS = [
        RequestIdStamp::class,
        RedeliveryStamp::class,
        DelayStamp::class,
        SentToFailureTransportStamp::class,
        ErrorDetailsStamp::class,
        SentStamp::class,
        BusNameStamp::class,
        TransportMessageIdStamp::class,
    ];

    private const STAMP_HEADER_PREFIX = 'X-Message-Stamp-';

    /** @var list<class-string> */
    private readonly array $allowedMessages;

    /**
     * @param list<class-string> $allowedMessages messages this service may publish or consume
     */
    public function __construct(
        SymfonySerializerInterface $serializer,
        array $allowedMessages,
        private readonly bool $acceptLegacyPhp = false,
    ) {
        $this->allowedMessages = array_values($allowedMessages);

        // Microsecond precision: occurredAt must survive the round trip unchanged.
        parent::__construct($serializer, 'json', ['datetime_format' => 'Y-m-d\TH:i:s.uP']);
    }

    /**
     * @param array<string, mixed> $encodedEnvelope untrusted: the shape is validated here, not assumed
     */
    public function decode(array $encodedEnvelope): Envelope
    {
        $headers = $encodedEnvelope['headers'] ?? null;
        $body = $encodedEnvelope['body'] ?? null;

        if (!\is_string($body) || '' === $body) {
            throw new MessageDecodingFailedException('Message rejected: empty body.');
        }

        // JSON messages always carry the `type` header (see Serializer::encode()); the legacy format has none.
        if (!\is_array($headers) || !isset($headers['type'])) {
            return $this->decodeLegacyPhp($body);
        }

        $type = $headers['type'];
        if (!\is_string($type) || !\in_array($type, $this->allowedMessages, true)) {
            throw new MessageDecodingFailedException('Message rejected: message type is not allowed.');
        }
        if (!str_starts_with(ltrim($body), '{')) {
            throw new MessageDecodingFailedException('Message rejected: body is not a JSON object.');
        }

        foreach (array_keys($headers) as $name) {
            if (!\is_string($name) || !str_starts_with($name, self::STAMP_HEADER_PREFIX)) {
                continue;
            }
            if (!\in_array(substr($name, \strlen(self::STAMP_HEADER_PREFIX)), self::ALLOWED_STAMPS, true)) {
                unset($headers[$name]);
            }
        }
        $encodedEnvelope['headers'] = $headers;

        return parent::decode($encodedEnvelope);
    }

    private static function isIncomplete(object $value): bool
    {
        return '__PHP_Incomplete_Class' === $value::class;
    }

    private function decodeLegacyPhp(string $body): Envelope
    {
        if (!$this->acceptLegacyPhp) {
            throw new MessageDecodingFailedException('Message rejected: not a JSON message (PHP-serialized messages are not accepted).');
        }

        // Same framing as Messenger's PhpSerializer (addslashes(serialize()) and optionally base64).
        if (!str_ends_with($body, '}')) {
            $decoded = base64_decode($body, true);
            if (false === $decoded) {
                throw new MessageDecodingFailedException('Message rejected: unreadable legacy body.');
            }
            $body = $decoded;
        }

        $allowedClasses = [
            Envelope::class,
            RequestAccessNotificationMessage::class,
            FlattenException::class,
            \DateTimeImmutable::class,
            \DateTimeZone::class,
            ...self::ALLOWED_STAMPS,
            ...$this->allowedMessages,
        ];
        if (class_exists(\Symfony\Component\Messenger\Bridge\Amqp\Transport\AmqpStamp::class)) {
            $allowedClasses[] = \Symfony\Component\Messenger\Bridge\Amqp\Transport\AmqpStamp::class;
        }

        $envelope = @unserialize(stripslashes($body), ['allowed_classes' => $allowedClasses]);

        if (!$envelope instanceof Envelope || self::isIncomplete($envelope->getMessage())) {
            throw new MessageDecodingFailedException('Message rejected: legacy payload is not an envelope of an allowed message.');
        }
        foreach ($envelope->all() as $stamps) {
            foreach ($stamps as $stamp) {
                if (self::isIncomplete($stamp)) {
                    throw new MessageDecodingFailedException('Message rejected: legacy payload contains a class that is not allowed.');
                }
            }
        }

        $type = $envelope->getMessage()::class;
        if (RequestAccessNotificationMessage::class !== $type && !\in_array($type, $this->allowedMessages, true)) {
            throw new MessageDecodingFailedException('Message rejected: message type is not allowed.');
        }

        return $envelope;
    }
}
