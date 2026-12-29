<?php

declare(strict_types=1);

namespace App\Geocoding;

/**
 * Who is asking: used for the limits and, as a truncated hash, to count distinct callers in the circuit breaker
 * (G1-S01). Never sent to the geocoder and never part of the cache key (GEO-P23).
 */
final readonly class GeocodingCaller
{
    public function __construct(
        public string $instanceId,
        public string $userId,
        public string $ip,
    ) {
    }
}
