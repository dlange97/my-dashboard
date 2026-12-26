<?php

declare(strict_types=1);

namespace App\Geocoding\Guard;

use Psr\Cache\CacheItemPoolInterface;
use Psr\Clock\ClockInterface;
use Symfony\Component\Lock\LockFactory;

/**
 * Global token bucket for calls to the geocoder (GEO-P18): `ratePerSecond` tokens per second, burst of the same size,
 * cache misses only. No waiting in PHP-FPM: an empty bucket is a 503 with Retry-After: 1.
 */
final readonly class UpstreamTokenBucket
{
    private const KEY = 'geocoding_bucket';

    public function __construct(
        private CacheItemPoolInterface $pool,
        private LockFactory $lockFactory,
        private ClockInterface $clock,
        private int $ratePerSecond,
    ) {
    }

    public function tryConsume(): bool
    {
        $rate = max(1, $this->ratePerSecond);
        $lock = $this->lockFactory->createLock('geocoding_bucket', 2.0);
        if (!$lock->acquire(false)) {
            // Another worker is updating the bucket right now: treat as "no token" instead of queueing.
            return false;
        }

        try {
            $now = (float) $this->clock->now()->format('U.u');
            $item = $this->pool->getItem(self::KEY);
            $state = $item->get();
            $tokens = (float) $rate;
            if (is_array($state) && is_float($state['tokens'] ?? null) && is_float($state['at'] ?? null)) {
                $elapsed = max(0.0, $now - $state['at']);
                $tokens = min((float) $rate, $state['tokens'] + $elapsed * $rate);
            }
            if ($tokens < 1.0 - 1e-6) {
                $item->set(['tokens' => $tokens, 'at' => $now])->expiresAfter(60);
                $this->pool->save($item);

                return false;
            }
            $item->set(['tokens' => $tokens - 1.0, 'at' => $now])->expiresAfter(60);
            $this->pool->save($item);

            return true;
        } finally {
            $lock->release();
        }
    }
}
