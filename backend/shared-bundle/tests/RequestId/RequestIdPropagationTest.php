<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Tests\RequestId;

use Monolog\Handler\TestHandler;
use Monolog\Logger;
use MyDashboard\Shared\RequestId\RequestIdMiddleware;
use MyDashboard\Shared\RequestId\RequestIdProcessor;
use MyDashboard\Shared\RequestId\RequestIdStamp;
use MyDashboard\Shared\RequestId\RequestIdStorage;
use MyDashboard\Shared\RequestId\RequestIdWorkerSubscriber;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Messenger\Envelope;
use Symfony\Component\Messenger\Event\WorkerMessageReceivedEvent;
use Symfony\Component\Messenger\Event\WorkerRunningEvent;
use Symfony\Component\Messenger\Middleware\StackMiddleware;
use Symfony\Component\Messenger\Stamp\ReceivedStamp;
use Symfony\Component\Messenger\Worker;
use Symfony\Component\Uid\Uuid;

/**
 * Producer (HTTP request id -> stamp) -> transport -> consumer (stamp -> logs).
 */
final class RequestIdPropagationTest extends TestCase
{
    public function testDispatchedMessageCarriesTheCurrentRequestId(): void
    {
        $storage = new RequestIdStorage();
        $storage->set('req-1234567890');

        $envelope = (new RequestIdMiddleware($storage))->handle(new Envelope(new \stdClass()), new StackMiddleware());

        self::assertSame('req-1234567890', $envelope->last(RequestIdStamp::class)?->requestId);
    }

    public function testDispatchOutsideHttpGetsAFreshId(): void
    {
        $envelope = (new RequestIdMiddleware(new RequestIdStorage()))
            ->handle(new Envelope(new \stdClass()), new StackMiddleware());

        self::assertTrue(Uuid::isValid((string) $envelope->last(RequestIdStamp::class)?->requestId));
    }

    public function testReceivedEnvelopeKeepsTheProducerStamp(): void
    {
        $storage = new RequestIdStorage();
        $storage->set('consumer-side-id');
        $received = new Envelope(new \stdClass(), [new RequestIdStamp('producer-id-123'), new ReceivedStamp('async')]);

        $envelope = (new RequestIdMiddleware($storage))->handle($received, new StackMiddleware());

        self::assertCount(1, $envelope->all(RequestIdStamp::class));
        self::assertSame('producer-id-123', $envelope->last(RequestIdStamp::class)?->requestId);
    }

    public function testWorkerLogsWithTheProducerIdAndClearsItAfterwards(): void
    {
        $storage = new RequestIdStorage();
        $subscriber = new RequestIdWorkerSubscriber($storage);
        $handler = new TestHandler();
        $logger = new Logger('messenger', [$handler], [new RequestIdProcessor($storage)]);

        $subscriber->onMessageReceived(new WorkerMessageReceivedEvent(
            new Envelope(new \stdClass(), [new RequestIdStamp('producer-id-123')]),
            'async',
        ));
        $logger->info('handled');
        $subscriber->onWorkerRunning(new WorkerRunningEvent($this->createMock(Worker::class), true));
        $logger->info('idle');

        self::assertSame('producer-id-123', $handler->getRecords()[0]->extra['request_id']);
        self::assertArrayNotHasKey('request_id', $handler->getRecords()[1]->extra);
    }

    public function testMessageWithoutStampGetsOwnIdInTheWorker(): void
    {
        $storage = new RequestIdStorage();

        (new RequestIdWorkerSubscriber($storage))
            ->onMessageReceived(new WorkerMessageReceivedEvent(new Envelope(new \stdClass()), 'async'));

        self::assertTrue(Uuid::isValid((string) $storage->get()));
    }

    public function testStampSurvivesSerialization(): void
    {
        $envelope = new Envelope(new \stdClass(), [new RequestIdStamp('producer-id-123')]);

        /** @var Envelope $copy */
        $copy = unserialize(serialize($envelope));

        self::assertSame('producer-id-123', $copy->last(RequestIdStamp::class)?->requestId);
    }
}
