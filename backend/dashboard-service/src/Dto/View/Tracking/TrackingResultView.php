<?php

declare(strict_types=1);

namespace App\Dto\View\Tracking;

use OpenApi\Attributes as OA;

/** A found item: link and a few facts (OpenAPI only). */
#[OA\Schema(required: ['id', 'url', 'domain', 'title', 'kind', 'price', 'currency', 'areaM2', 'rooms', 'location', 'publishedAt', 'provider', 'state', 'isNew', 'firstSeenAt'])]
final class TrackingResultView
{
    public string $id;
    public string $url;
    public string $domain;
    public string $title;
    public string $kind;
    public ?float $price;
    public ?string $currency;
    public ?float $areaM2;
    public ?int $rooms;
    public ?string $location;
    public ?string $publishedAt;
    public string $provider;
    #[OA\Property(enum: ['active', 'saved', 'hidden'])]
    public string $state;
    public bool $isNew;
    #[OA\Property(format: 'date-time')]
    public string $firstSeenAt;
}
