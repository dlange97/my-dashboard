<?php

declare(strict_types=1);

namespace App\Geocoding\Guard;

use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Lock\LockInterface;

/**
 * At most `maxConcurrency` geocoder requests in flight for the whole service (GEO-P19), as N non-blocking lock
 * slots in the shared lock store (flock: one container; a networked store is needed for several replicas).
 * No free slot = 503 at once, never a queue in PHP-FPM.
 */
final readonly class ConcurrencyLimiter
{
    public function __construct(
        private LockFactory $lockFactory,
        private int $maxConcurrency,
    ) {
    }

    public function acquire(): ?LockInterface
    {
        for ($slot = 0; $slot < max(1, $this->maxConcurrency); $slot++) {
            $lock = $this->lockFactory->createLock('geocoding_slot_' . $slot, 10.0);
            if ($lock->acquire(false)) {
                return $lock;
            }
        }

        return null;
    }
}
