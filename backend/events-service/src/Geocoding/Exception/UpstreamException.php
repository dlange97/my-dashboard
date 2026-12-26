<?php

declare(strict_types=1);

namespace App\Geocoding\Exception;

/**
 * Internal: the geocoder call failed. Replaces every HttpClient exception, whose messages contain the request URL
 * and therefore the query (GEO-32). Only a fixed reason token; the previous exception is deliberately dropped.
 */
final class UpstreamException extends \RuntimeException
{
    public function __construct(public readonly string $reason)
    {
        parent::__construct('Geocoder request failed: ' . $reason);
    }
}
