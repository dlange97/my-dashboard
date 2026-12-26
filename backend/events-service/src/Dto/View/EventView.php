<?php

declare(strict_types=1);

namespace App\Dto\View;

use OpenApi\Attributes as OA;

/** Response model (OpenAPI only) of EventViewSerializer; kept in sync by ApiContractTest. */
#[OA\Schema(required: ['id', 'version', 'title', 'startAt', 'ownerId', 'sharedWithUserIds'])]
final class EventView
{
    public int $id;
    /** L2 (SR-L18): change counter of this aggregate, +1 per committed change; live events carry the same number. */
    #[OA\Property(minimum: 1)]
    public int $version;
    public string $title;
    public ?string $description;
    #[OA\Property(format: 'date-time')]
    public string $startAt;
    #[OA\Property(format: 'date-time')]
    public ?string $endAt;
    /** @var array<string, mixed>|null */
    #[OA\Property(
        type: 'object',
        nullable: true,
        properties: [
            new OA\Property(property: 'display_name', type: 'string', nullable: true),
            new OA\Property(property: 'lat', type: 'number', format: 'float', nullable: true),
            new OA\Property(property: 'lon', type: 'number', format: 'float', nullable: true),
        ],
    )]
    public ?array $location;
    public string $ownerId;
    /** @var list<string> */
    public array $sharedWithUserIds;
    #[OA\Property(format: 'date-time')]
    public ?string $createdAt;
    #[OA\Property(format: 'date-time')]
    public ?string $updatedAt;
    #[OA\Property(description: 'Set when the event is in the trash (K6).', format: 'date-time')]
    public ?string $deletedAt;
}
