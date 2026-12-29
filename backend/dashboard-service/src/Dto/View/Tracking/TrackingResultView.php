<?php

declare(strict_types=1);

namespace App\Dto\View\Tracking;

use OpenApi\Attributes as OA;

/** A found item: link and a few facts (OpenAPI only). */
#[OA\Schema(required: ['id', 'url', 'domain', 'title', 'kind', 'price', 'currency', 'areaM2', 'rooms', 'location', 'publishedAt', 'provider', 'state', 'isNew', 'firstSeenAt', 'lastSeenAt', 'previousPrice', 'priceChangedAt', 'priceTrackable', 'status', 'note', 'annotatedAt', 'annotationVersion'])]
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
    #[OA\Property(format: 'date-time')]
    public string $lastSeenAt;
    #[OA\Property(description: 'Price before the last change, in `currency`.')]
    public ?float $previousPrice;
    #[OA\Property(format: 'date-time')]
    public ?string $priceChangedAt;
    #[OA\Property(description: 'False when the source has no stable address (Gemini), so price changes cannot be seen.')]
    public bool $priceTrackable;
    #[OA\Property(enum: ['to_view', 'contacted', 'viewed', 'rejected'])]
    public ?string $status;
    #[OA\Property(description: 'Shared with the instance. Plain text.', maxLength: 1000)]
    public ?string $note;
    #[OA\Property(format: 'date-time')]
    public ?string $annotatedAt;
    #[OA\Property(description: 'Send it back with a change of the status or note.')]
    public int $annotationVersion;
}
