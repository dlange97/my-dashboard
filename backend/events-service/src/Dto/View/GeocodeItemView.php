<?php

declare(strict_types=1);

namespace App\Dto\View;

use OpenApi\Attributes as OA;

/** Response model (OpenAPI only): one geocoding hit, the only four fields the proxy returns (GEO-P08). */
#[OA\Schema(required: ['lat', 'lon', 'displayName', 'type'])]
final class GeocodeItemView
{
    #[OA\Property(description: 'Latitude, 6 decimals.', maximum: 90, minimum: -90)]
    public float $lat;
    #[OA\Property(description: 'Longitude, 6 decimals.', maximum: 180, minimum: -180)]
    public float $lon;
    #[OA\Property(description: 'Composed and cleaned server side (no control or bidi characters). Untrusted text: render as text only.', maxLength: 255, minLength: 1)]
    public string $displayName;
    #[OA\Property(description: 'OSM class value, e.g. city, house, street.', pattern: '^[a-z_]{1,32}$', nullable: true)]
    public ?string $type;
}
