<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Live;

use Doctrine\Persistence\ManagerRegistry;
use MyDashboard\Shared\Message\LiveChange;
use Psr\Log\LoggerInterface;
use Symfony\Component\Messenger\MessageBusInterface;
use Symfony\Contracts\Service\ResetInterface;

/**
 * Sends LiveChange messages ONLY after the database commit (SR-L10) and never breaks the write (SR-L13).
 *
 * - No transaction open (the usual case: Doctrine's flush committed its own transaction before postFlush):
 *   sent at once.
 * - Inside an explicit transaction: kept until the outermost commit and dropped on rollback; the DBAL middleware
 *   (Doctrine\LiveTransactionMiddleware) reports both.
 * Any error of the bus (broker down, serializer) is logged and swallowed: the event is only a hint, the clients have
 * catch-up and polling.
 */
final class LiveChangeDispatcher implements ResetInterface
{
    /** @var list<LiveChange> */
    private array $staged = [];

    public function __construct(
        private readonly MessageBusInterface $bus,
        private readonly ManagerRegistry $doctrine,
        private readonly LoggerInterface $logger,
    ) {
    }

    /** @param list<LiveChange> $changes */
    public function queue(array $changes): void
    {
        if ($changes === []) {
            return;
        }
        if ($this->inTransaction()) {
            array_push($this->staged, ...$changes);

            return;
        }
        $this->send($changes);
    }

    /** Outermost commit (from the DBAL middleware). */
    public function committed(): void
    {
        $staged = $this->staged;
        $this->staged = [];
        $this->send($staged);
    }

    /** Outermost rollback: nothing of it happened. */
    public function rolledBack(): void
    {
        $this->staged = [];
    }

    public function reset(): void
    {
        $this->staged = [];
    }

    /** @param list<LiveChange> $changes */
    private function send(array $changes): void
    {
        foreach ($changes as $change) {
            try {
                $this->bus->dispatch($change);
            } catch (\Throwable $e) {
                $this->logger->warning('live_change_dispatch_failed', [
                    'event' => 'live_change_dispatch_failed',
                    'liveEvent' => $change->envelope['event'] ?? null,
                    'error' => $e::class,
                ]);
            }
        }
    }

    private function inTransaction(): bool
    {
        try {
            foreach ($this->doctrine->getConnections() as $connection) {
                if ($connection instanceof \Doctrine\DBAL\Connection && $connection->isTransactionActive()) {
                    return true;
                }
            }
        } catch (\Throwable) {
            return false;
        }

        return false;
    }
}
