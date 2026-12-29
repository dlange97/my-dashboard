<?php

declare(strict_types=1);

namespace App\Geocoding\Guard;

use App\Geocoding\Exception\GeocodingRateLimitedException;
use Psr\Cache\CacheItemPoolInterface;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\RateLimiter\RateLimiterFactory;
use Symfony\Component\RateLimiter\Storage\CacheStorage;

/**
 * Per-caller limits of the geocoding proxy (GEO-P20, D-8), consumed BEFORE the cache, so cache hits count too
 * (no cache enumeration, no bulk geocoding): search per `instanceId:userId` per minute and per day, reverse
 * likewise, all geocoding of an instance per day, and per client IP per minute (`geocode_ip`, NAT; below the global `api`
 * limiter of 100/min per IP, so geocoding alone cannot use up the IP's whole API budget).
 */
final class GeocodingRateLimits
{
    public const SEARCH = 'search';
    public const REVERSE = 'reverse';

    /** @var array<string, RateLimiterFactory> */
    private array $factories = [];

    public function __construct(
        private readonly CacheItemPoolInterface $pool,
        private readonly LockFactory $lockFactory,
        private readonly int $searchPerMinute,
        private readonly int $searchPerDay,
        private readonly int $reversePerMinute,
        private readonly int $reversePerDay,
        private readonly int $instancePerDay,
        private readonly int $ipPerMinute,
    ) {
    }

    /** @throws GeocodingRateLimitedException */
    public function consume(string $endpoint, string $instanceId, string $userId, string $ip): void
    {
        $caller = $instanceId . ':' . $userId;
        // G1-S02: from the narrowest to the widest budget, stopping at the first refusal. A request refused for
        // the user (or the IP) never reaches the instance budget, so one member cannot use up the whole instance.
        // The narrower tokens of an accepted-then-refused request stay spent: they belong to the same caller.
        $checks = [['geocode_ip', $this->ipPerMinute, '1 minute', 'sliding_window', $ip]];
        $checks = array_merge($checks, $endpoint === self::SEARCH
            ? [
                ['geocode_search_minute', $this->searchPerMinute, '1 minute', 'sliding_window', $caller],
                ['geocode_search_day', $this->searchPerDay, '1 day', 'fixed_window', $caller],
            ]
            : [
                ['geocode_reverse_minute', $this->reversePerMinute, '1 minute', 'sliding_window', $caller],
                ['geocode_reverse_day', $this->reversePerDay, '1 day', 'fixed_window', $caller],
            ]);
        $checks[] = ['geocode_instance_day', $this->instancePerDay, '1 day', 'fixed_window', $instanceId];

        foreach ($checks as [$id, $limit, $interval, $policy, $key]) {
            $result = $this->factory($id, $limit, $interval, $policy)->create($key)->consume(1);
            if (!$result->isAccepted()) {
                throw new GeocodingRateLimitedException(max(1, $result->getRetryAfter()->getTimestamp() - time()));
            }
        }
    }

    private function factory(string $id, int $limit, string $interval, string $policy): RateLimiterFactory
    {
        return $this->factories[$id] ??= new RateLimiterFactory(
            ['id' => $id, 'policy' => $policy, 'limit' => max(1, $limit), 'interval' => $interval],
            new CacheStorage($this->pool),
            $this->lockFactory,
        );
    }
}
