<?php

declare(strict_types=1);

namespace App\Geocoding\Exception;

/**
 * The geocoder cannot answer now (timeout, transport error, bad response, open circuit, capacity): 503
 * `geocoding_unavailable` with Retry-After. `reason` is a fixed token for logs; there is never a URL, a query
 * or upstream content in it (GEO-24, GEO-32).
 */
final class GeocodingUnavailableException extends \RuntimeException
{
    public function __construct(public readonly string $reason, public readonly int $retryAfter)
    {
        parent::__construct('Geocoding is temporarily unavailable.');
    }
}
