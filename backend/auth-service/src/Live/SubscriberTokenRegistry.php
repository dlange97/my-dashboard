<?php

declare(strict_types=1);

namespace App\Live;

use Psr\Cache\CacheItemPoolInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

/**
 * D-L14 / SR-L32 (P4b): the hub's "per token" limit (5 streams) counts the raw token, not the subject, so one account
 * could open 5 streams per token it holds. This registry caps the subscriber tokens that are valid at the same time
 * for one user: at most MAX_VALID (8), so at most 8 x 5 = 40 streams per account. A further request is refused (429)
 * until the oldest token expires; it is not "evicted", because the hub would keep honouring it until `exp`.
 *
 * Stores only `jti => exp` under a hashed key (no token, no claims). Best effort under concurrency: two parallel
 * requests may both pass at the 8th slot, which is acceptable for this limit (the rate limiter bounds the rest).
 */
final readonly class SubscriberTokenRegistry
{
    public const MAX_VALID = 8;

    public function __construct(
        #[Autowire(service: 'cache.app')] private CacheItemPoolInterface $cache,
    ) {
    }

    /**
     * Records the token, or returns the seconds until a slot frees up when the user already holds MAX_VALID tokens.
     *
     * @return int|null null = recorded; int = retry after (seconds, >= 1)
     */
    public function reserve(string $userId, string $jti, int $expiresAt, int $now): ?int
    {
        $item = $this->cache->getItem('live_sub_' . hash('sha256', $userId));
        $valid = [];
        $stored = $item->isHit() ? $item->get() : [];
        if (is_array($stored)) {
            foreach ($stored as $id => $exp) {
                if (is_string($id) && is_int($exp) && $exp > $now) {
                    $valid[$id] = $exp;
                }
            }
        }

        if (count($valid) >= self::MAX_VALID) {
            return max(1, min($valid) - $now);
        }

        $valid[$jti] = $expiresAt;
        $item->set($valid);
        $item->expiresAfter(max(1, max($valid) - $now));
        $this->cache->save($item);

        return null;
    }
}
