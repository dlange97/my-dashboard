<?php

declare(strict_types=1);

namespace App\Dto\View;

use OpenApi\Attributes as OA;

/** Response model (OpenAPI only) of RouteViewSerializer; kept in sync by ApiContractTest. */
#[OA\Schema(required: ['id', 'version', 'name', 'geoJson', 'color', 'waypoints'])]
final class RouteView
{
    public int $id;
    /** L2 (SR-L18): change counter of this aggregate, +1 per committed change; live events carry the same number. */
    #[OA\Property(minimum: 1)]
    public int $version;
    public string $name;
    public ?string $description;
    /** @var array<string, mixed> */
    #[OA\Property(type: 'object', additionalProperties: true)]
    public array $geoJson;
    public ?float $distanceMeters;
    public ?int $durationMinutes;
    public string $color;
    /** @var list<mixed> */
    #[OA\Property(type: 'array', items: new OA\Items(type: 'object', additionalProperties: true))]
    public array $waypoints;
    public ?int $eventId;
    #[OA\Property(format: 'date-time')]
    public ?string $createdAt;
    #[OA\Property(format: 'date-time')]
    public ?string $updatedAt;
}
