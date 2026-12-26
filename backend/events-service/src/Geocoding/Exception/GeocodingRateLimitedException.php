<?php

declare(strict_types=1);

namespace App\Geocoding\Exception;

/** A per-user, per-instance or per-IP geocoding limit is exhausted (GEO-P20): 429 `rate_limited`. */
final class GeocodingRateLimitedException extends \RuntimeException
{
    public function __construct(public readonly int $retryAfter)
    {
        parent::__construct('Too many geocoding requests.');
    }
}
