<?php

declare(strict_types=1);

namespace App\Dto\Input;

use MyDashboard\Shared\Http\InputPayloadTrait;
use OpenApi\Attributes as OA;
use Symfony\Component\Validator\Constraints as Assert;

/** POST /events. */
#[OA\Schema(required: ['title', 'startAt'])]
final class EventCreateInput
{
    use InputPayloadTrait;

    #[Assert\NotBlank]
    #[Assert\Length(max: 255)]
    public ?string $title;

    #[OA\Property(nullable: true)]
    public ?string $description;

    #[Assert\NotBlank]
    #[OA\Property(description: 'ISO 8601 date-time.', format: 'date-time', example: '2026-12-31T18:00:00+01:00')]
    public ?string $startAt;

    #[OA\Property(description: 'ISO 8601 date-time.', format: 'date-time', nullable: true)]
    public ?string $endAt;

    /** @var array<string, mixed>|null */
    #[OA\Property(
        description: 'Place; null clears it. Numeric strings are accepted for lat/lon.',
        type: 'object',
        nullable: true,
        properties: [
            new OA\Property(property: 'display_name', type: 'string', nullable: true),
            new OA\Property(property: 'lat', type: 'number', format: 'float', nullable: true),
            new OA\Property(property: 'lon', type: 'number', format: 'float', nullable: true),
        ],
    )]
    public ?array $location;
}
