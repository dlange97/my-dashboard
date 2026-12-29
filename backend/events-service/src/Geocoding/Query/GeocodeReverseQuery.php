<?php

declare(strict_types=1);

namespace App\Geocoding\Query;

/** Validated `GET /events/geocode/reverse` input, coordinates rounded to 5 places (~1 m). */
final readonly class GeocodeReverseQuery
{
    public function __construct(
        public float $lat,
        public float $lon,
        public string $lang,
    ) {
    }
}
