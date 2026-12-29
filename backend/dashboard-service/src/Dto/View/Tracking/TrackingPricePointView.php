<?php

declare(strict_types=1);

namespace App\Dto\View\Tracking;

use OpenApi\Attributes as OA;

/** A price read during a check (OpenAPI only). */
#[OA\Schema(required: ['price', 'currency', 'provider', 'seenAt'])]
final class TrackingPricePointView
{
    public float $price;
    public string $currency;
    public string $provider;
    #[OA\Property(format: 'date-time')]
    public string $seenAt;
}
