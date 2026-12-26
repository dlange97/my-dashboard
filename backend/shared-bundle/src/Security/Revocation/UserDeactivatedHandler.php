<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Security\Revocation;

use MyDashboard\Shared\Message\UserDeactivated;
use Psr\Log\LoggerInterface;

/**
 * K33 / SR-L19 (2-3): consumes UserDeactivated from this service's own `user_events` queue. Idempotent (upsert).
 * A malformed message is logged and dropped (retrying it cannot help); a database error is rethrown so Messenger
 * retries it.
 *
 * L2-02: `at` more than MAX_FUTURE_SECONDS ahead of this host's clock is refused (logged as an error). A future `at`
 * would otherwise lock the account for good: the upsert never moves `revoked_at` back and the 7-day purge never
 * reaches it. auth sends `at` = deactivation time + a 2 s margin (L2-14), so the bound only leaves room for clock skew.
 */
final readonly class UserDeactivatedHandler
{
    public const MAX_FUTURE_SECONDS = 300;

    /** @var \Closure(): int */
    private \Closure $clock;

    /**
     * @param (\Closure(): int)|null $clock unix seconds (tests)
     */
    public function __construct(private RevokedUserStore $store, private LoggerInterface $logger, ?\Closure $clock = null)
    {
        $this->clock = $clock ?? static fn (): int => time();
    }

    public function __invoke(UserDeactivated $message): void
    {
        if (!RevokedUserStore::isValidUserId($message->userId) || $message->at <= 0) {
            $this->logger->warning('user_deactivated_rejected', ['event' => 'user_deactivated_rejected', 'reason' => 'malformed', 'messageId' => $message->messageId]);

            return;
        }
        if ($message->at > ($this->clock)() + self::MAX_FUTURE_SECONDS) {
            $this->logger->error('user_deactivated_rejected', ['event' => 'user_deactivated_rejected', 'reason' => 'future_at', 'messageId' => $message->messageId, 'userId' => $message->userId]);

            return;
        }
        $this->store->revoke($message->userId, $message->at);
        $this->logger->info('user_revoked', ['event' => 'user_revoked', 'userId' => $message->userId, 'messageId' => $message->messageId]);
    }
}
