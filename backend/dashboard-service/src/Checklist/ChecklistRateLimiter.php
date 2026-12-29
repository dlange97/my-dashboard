<?php

declare(strict_types=1);

namespace App\Checklist;

use MyDashboard\Shared\Http\ProblemHttpException;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\RateLimiter\RateLimiterFactory;

/**
 * SR-C15/SR-C16: limits independent of the client IP. Per (user, instance): sync 60 requests/min, changes 120/min,
 * share 30/h per owner, full downloads (cursor null) 60/h, catch-up reads (a cursor more than one scan budget behind
 * the head, C-SEC-02) 30 per 10 minutes. Per USER, all instances together (C-SEC-03, N1, N2/N4: a member of several
 * instances gets no extra budget): operations as a token bucket (burst 1000, then 10 per second; a batch of 200 costs
 * 200) and 20000 operations per day. 429 problem+json `rate_limited` with `Retry-After`.
 */
final class ChecklistRateLimiter
{
    public const SYNC = 'sync';
    public const SYNC_OPS = 'sync_ops';
    public const SYNC_OPS_DAILY = 'sync_ops_daily';
    public const CHANGES = 'changes';
    public const SHARE = 'share';
    public const RESET = 'reset';
    public const CATCH_UP = 'catch_up';
    /** Mirrors config/packages/rate_limiter.yaml (checklist_sync_ops, checklist_sync_ops_daily). */
    public const SYNC_OPS_BURST = 1000;
    public const SYNC_OPS_DAILY_LIMIT = 20000;

    /** Buckets keyed by the user alone (N1): the budget of a user does not grow with the number of their instances. */
    private const PER_USER = [self::SYNC_OPS, self::SYNC_OPS_DAILY];

    /** @var array<string, RateLimiterFactory> */
    private readonly array $limiters;

    public function __construct(
        #[Autowire(service: 'limiter.checklist_sync')] RateLimiterFactory $sync,
        #[Autowire(service: 'limiter.checklist_sync_ops')] RateLimiterFactory $syncOps,
        #[Autowire(service: 'limiter.checklist_sync_ops_daily')] RateLimiterFactory $syncOpsDaily,
        #[Autowire(service: 'limiter.checklist_changes')] RateLimiterFactory $changes,
        #[Autowire(service: 'limiter.checklist_share')] RateLimiterFactory $share,
        #[Autowire(service: 'limiter.checklist_reset')] RateLimiterFactory $reset,
        #[Autowire(service: 'limiter.checklist_catch_up')] RateLimiterFactory $catchUp,
    ) {
        $this->limiters = [
            self::SYNC => $sync, self::SYNC_OPS => $syncOps, self::SYNC_OPS_DAILY => $syncOpsDaily,
            self::CHANGES => $changes, self::SHARE => $share, self::RESET => $reset, self::CATCH_UP => $catchUp,
        ];
    }

    /** @throws ProblemHttpException 429 rate_limited */
    public function consume(string $bucket, string $userId, string $instanceId, int $tokens = 1): void
    {
        if ($tokens < 1) {
            return;
        }
        $limit = $this->limiters[$bucket]->create(self::key($bucket, $userId, $instanceId))->consume($tokens);
        if ($limit->isAccepted()) {
            return;
        }

        throw self::tooManyRequests('Rate limit exceeded. Please slow down.', 'rate_limited', max(1, $limit->getRetryAfter()->getTimestamp() - time()));
    }

    /** Like consume(), but answers instead of throwing (sync applies its operations and only skips the catch-up). */
    public function tryConsume(string $bucket, string $userId, string $instanceId): bool
    {
        return $this->limiters[$bucket]->create(self::key($bucket, $userId, $instanceId))->consume(1)->isAccepted();
    }

    /** 429 problem+json with `Retry-After` (also used for `sync_in_progress`). */
    public static function tooManyRequests(string $detail, string $code, int $retryIn): ProblemHttpException
    {
        return new ProblemHttpException(
            429,
            $detail,
            $code,
            [],
            ['Retry-After' => (string) $retryIn, 'X-RateLimit-Retry-After' => (string) $retryIn],
            extra: ['retryAfter' => $retryIn],
        );
    }

    private static function key(string $bucket, string $userId, string $instanceId): string
    {
        return in_array($bucket, self::PER_USER, true) ? 'user:' . $userId : $instanceId . ':' . $userId;
    }
}
