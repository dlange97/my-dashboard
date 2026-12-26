<?php

declare(strict_types=1);

namespace App\Dto\View;

use OpenApi\Attributes as OA;

/** Response model (OpenAPI only) of JwtSessionSettingService::serialize(). */
#[OA\Schema(required: ['id', 'name', 'ttlSeconds', 'ttlDays'])]
final class JwtSessionSettingView
{
    public int $id;
    public string $name;
    public int $ttlSeconds;
    public float $ttlDays;
    #[OA\Property(format: 'date-time')]
    public ?string $createdAt;
    #[OA\Property(format: 'date-time')]
    public ?string $updatedAt;
}
