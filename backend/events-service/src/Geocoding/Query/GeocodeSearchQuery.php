<?php

declare(strict_types=1);

namespace App\Geocoding\Query;

/** Validated, normalized `GET /events/geocode/search` input. Coordinates of the bias are rounded to 2 places. */
final readonly class GeocodeSearchQuery
{
    public function __construct(
        public string $text,
        public string $lang,
        public ?float $biasLat = null,
        public ?float $biasLon = null,
    ) {
    }
}
