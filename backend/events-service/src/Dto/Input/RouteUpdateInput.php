<?php

declare(strict_types=1);

namespace App\Dto\Input;

use MyDashboard\Shared\Http\InputPayloadTrait;
use OpenApi\Attributes as OA;
use Symfony\Component\Validator\Constraints as Assert;

/** PUT /events/routes/{id}: only the sent fields change. */
final class RouteUpdateInput
{
    use InputPayloadTrait;

    #[Assert\NotBlank(allowNull: true)]
    #[Assert\Length(max: 255)]
    public ?string $name;

    #[OA\Property(nullable: true)]
    public ?string $description;

    /** @var array<mixed>|null */
    #[OA\Property(description: 'GeoJSON (FeatureCollection) of the drawn path.', type: 'object', additionalProperties: true)]
    public ?array $geoJson;

    #[Assert\PositiveOrZero]
    #[OA\Property(nullable: true)]
    public ?float $distanceMeters;

    #[Assert\PositiveOrZero]
    #[OA\Property(nullable: true)]
    public ?int $durationMinutes;

    #[Assert\Length(max: 16)]
    #[OA\Property(example: '#6366f1')]
    public ?string $color;

    /** @var list<mixed>|null */
    #[OA\Property(type: 'array', items: new OA\Items(type: 'object', additionalProperties: true))]
    public ?array $waypoints;

    #[OA\Property(description: 'Linked event ID; null unlinks.', nullable: true)]
    public ?int $eventId;
}
