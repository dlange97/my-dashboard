<?php

declare(strict_types=1);

namespace App\Geocoding\Exception;

/** GEOCODING_ENABLED=false (GEO-30): 503 `geocoding_disabled`. */
final class GeocodingDisabledException extends \RuntimeException
{
    public function __construct()
    {
        parent::__construct('Geocoding is disabled.');
    }
}
