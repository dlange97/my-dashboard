<?php

declare(strict_types=1);

namespace App\Dto\Input;

use MyDashboard\Shared\Http\InputPayloadTrait;
use OpenApi\Attributes as OA;
use Symfony\Component\Validator\Constraints as Assert;

/** PUT|PATCH /events/{id}: only the sent fields change. */
final class EventUpdateInput
{
    use InputPayloadTrait;

    #[Assert\NotBlank(allowNull: true)]
    #[Assert\Length(max: 255)]
    public ?string $title;

    #[OA\Property(nullable: true)]
    public ?string $description;

    #[Assert\NotBlank(allowNull: true)]
    #[OA\Property(description: 'ISO 8601 date-time.', format: 'date-time')]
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
