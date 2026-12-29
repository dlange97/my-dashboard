<?php

declare(strict_types=1);

namespace App\Dto\Input;

use MyDashboard\Shared\Http\InputPayloadTrait;
use OpenApi\Attributes as OA;
use Symfony\Component\Validator\Constraints as Assert;

/** POST /events/points. */
#[OA\Schema(required: ['name', 'lat', 'lon'])]
final class MapPointCreateInput
{
    use InputPayloadTrait;

    #[Assert\NotBlank]
    #[Assert\Length(max: 255)]
    public ?string $name;

    #[OA\Property(nullable: true)]
    public ?string $description;

    #[Assert\NotNull]
    #[Assert\Range(min: -90, max: 90)]
    public ?float $lat;

    #[Assert\NotNull]
    #[Assert\Range(min: -180, max: 180)]
    public ?float $lon;
}
