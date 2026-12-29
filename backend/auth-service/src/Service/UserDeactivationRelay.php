<?php

declare(strict_types=1);

namespace App\Service;

use App\Entity\User;
use App\Entity\UserDeactivationOutbox;
use App\Repository\UserDeactivationOutboxRepository;
use Doctrine\ORM\EntityManagerInterface;
use MyDashboard\Shared\Message\UserDeactivated;
use Psr\Log\LoggerInterface;
use Symfony\Component\Messenger\MessageBusInterface;

/**
 * K33 / SR-L19 (2), L2-04: UserDeactivated goes through a transactional outbox (user_deactivation_outbox).
 *
 * - enqueue(): persists the row; the caller's flush writes it in the same transaction as the status change;
 * - send(): publishes one row to the `user_events` fanout and deletes it; on a broker error the row stays, with
 *   backoff, and the error is logged (`user_deactivated_publish_failed`, alert on it);
 * - relayDue(): retries every due row (auth-scheduler, `app:relay-user-deactivations` every 30 s).
 *
 * At-least-once: a row may be sent twice (e.g. the request and the relay at the same moment, or a crash between the
 * publish and the delete); the consumers' upsert is idempotent.
 *
 * `at` = now + AT_MARGIN_SECONDS (L2-14): the row is written just before the commit, and a refresh that read the
 * status before the commit may sign its JWT up to a second after it; the margin covers both. Nobody can obtain a new
 * access JWT of an inactive account inside the margin (login and refresh check the status), and the consumers accept
 * `at` up to 300 s ahead (UserDeactivatedHandler::MAX_FUTURE_SECONDS).
 */
final class UserDeactivationRelay
{
    public const AT_MARGIN_SECONDS = 2;
    public const BATCH = 100;

    /** @var \Closure(): int */
    private readonly \Closure $clock;

    /**
     * @param (\Closure(): int)|null $clock unix seconds (tests)
     */
    public function __construct(
        private readonly EntityManagerInterface $em,
        private readonly UserDeactivationOutboxRepository $outbox,
        private readonly MessageBusInterface $bus,
        private readonly LoggerInterface $logger,
        ?\Closure $clock = null,
    ) {
        $this->clock = $clock ?? static fn (): int => time();
    }

    /** Persists the outbox row of the deactivation; written by the caller's next flush (same transaction). */
    public function enqueue(User $user): UserDeactivationOutbox
    {
        $now = ($this->clock)();
        $row = new UserDeactivationOutbox((string) $user->getId(), $now + self::AT_MARGIN_SECONDS, $now);
        $this->em->persist($row);

        return $row;
    }

    /** Publishes the row and deletes it. Returns false (row kept for the relay) when the broker refuses it. */
    public function send(UserDeactivationOutbox $row): bool
    {
        try {
            $this->bus->dispatch(new UserDeactivated($row->getUserId(), $row->getRevokedAt()));
        } catch (\Throwable $e) {
            $row->markFailed(($this->clock)());
            $this->em->flush();
            $this->logger->error('user_deactivated_publish_failed', [
                'event' => 'user_deactivated_publish_failed',
                'userId' => $row->getUserId(),
                'attempts' => $row->getAttempts(),
                'error' => $e::class,
            ]);

            return false;
        }

        $this->em->remove($row);
        $this->em->flush();
        if ($row->getAttempts() > 0) {
            $this->logger->warning('user_deactivated_published_late', [
                'event' => 'user_deactivated_published_late',
                'userId' => $row->getUserId(),
                'attempts' => $row->getAttempts(),
                'delaySeconds' => max(0, ($this->clock)() - $row->getCreatedAt()),
            ]);
        }

        return true;
    }

    /**
     * Retries every due row (oldest first, at most BATCH per run).
     *
     * @return array{sent: int, failed: int, pending: int, oldestAgeSeconds: int}
     */
    public function relayDue(): array
    {
        $sent = $failed = 0;
        foreach ($this->outbox->findDue(($this->clock)(), self::BATCH) as $row) {
            if ($this->send($row)) {
                ++$sent;
            } else {
                ++$failed;
                // The broker is down: the next rows would fail the same way. The relay comes back in 30 s.
                break;
            }
        }

        return ['sent' => $sent, 'failed' => $failed] + $this->outbox->backlog(($this->clock)());
    }
}
