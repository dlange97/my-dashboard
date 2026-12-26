<?php

declare(strict_types=1);

namespace MyDashboard\Shared\RequestId;

use Symfony\Component\EventDispatcher\EventSubscriberInterface;
use Symfony\Component\Messenger\Event\WorkerMessageReceivedEvent;
use Symfony\Component\Messenger\Event\WorkerRunningEvent;

/**
 * Consumer side: every log line written while the worker processes a message (handler logs,
 * "handled successfully", retries, failures) carries the producer's correlation ID.
 * The ID is cleared when the worker goes back to polling.
 */
final readonly class RequestIdWorkerSubscriber implements EventSubscriberInterface
{
    public function __construct(private RequestIdStorage $storage)
    {
    }

    public static function getSubscribedEvents(): array
    {
        return [
            // Before the message is dispatched to the bus (and before any handler log).
            WorkerMessageReceivedEvent::class => ['onMessageReceived', 1024],
            WorkerRunningEvent::class => ['onWorkerRunning', -1024],
        ];
    }

    public function onMessageReceived(WorkerMessageReceivedEvent $event): void
    {
        $stamp = $event->getEnvelope()->last(RequestIdStamp::class);
        $this->storage->set($stamp instanceof RequestIdStamp ? $stamp->requestId : RequestIdStorage::generate());
    }

    public function onWorkerRunning(WorkerRunningEvent $event): void
    {
        $this->storage->set(null);
    }
}
