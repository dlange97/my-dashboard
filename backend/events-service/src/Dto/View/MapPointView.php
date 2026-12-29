<?php

declare(strict_types=1);

namespace App\Dto\View;

use OpenApi\Attributes as OA;

/** Response model (OpenAPI only) of MapPointViewSerializer; kept in sync by ApiContractTest. */
#[OA\Schema(required: ['id', 'version', 'name', 'lat', 'lon'])]
final class MapPointView
{
    public int $id;
    /** L2 (SR-L18): change counter of this aggregate, +1 per committed change; live events carry the same number. */
    #[OA\Property(minimum: 1)]
    public int $version;
    public string $name;
    public ?string $description;
    public float $lat;
    public float $lon;
    #[OA\Property(format: 'date-time')]
    public ?string $createdAt;
    #[OA\Property(format: 'date-time')]
    public ?string $updatedAt;
}
