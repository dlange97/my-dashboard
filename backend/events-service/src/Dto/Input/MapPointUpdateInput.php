<?php

declare(strict_types=1);

namespace App\Dto\Input;

use MyDashboard\Shared\Http\InputPayloadTrait;
use OpenApi\Attributes as OA;
use Symfony\Component\Validator\Constraints as Assert;

/** PUT|PATCH /events/points/{id}: only the sent fields change. */
final class MapPointUpdateInput
{
    use InputPayloadTrait;

    #[Assert\NotBlank(allowNull: true)]
    #[Assert\Length(max: 255)]
    public ?string $name;

    #[OA\Property(nullable: true)]
    public ?string $description;

    #[Assert\Range(min: -90, max: 90)]
    public ?float $lat;

    #[Assert\Range(min: -180, max: 180)]
    public ?float $lon;
}
