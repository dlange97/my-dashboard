<?php

declare(strict_types=1);

namespace App\Dto\View;

use Nelmio\ApiDocBundle\Attribute\Model;
use OpenApi\Attributes as OA;

/** Response model (OpenAPI only) of GET /events/geocode/reverse. */
#[OA\Schema(required: ['item', 'attribution', 'attributionUrl'])]
final class GeocodeReverseView
{
    #[OA\Property(ref: new Model(type: GeocodeItemView::class), nullable: true)]
    public ?GeocodeItemView $item;
    #[OA\Property(example: 'Dane © OpenStreetMap contributors, ODbL')]
    public string $attribution;
    #[OA\Property(example: 'https://www.openstreetmap.org/copyright')]
    public string $attributionUrl;
}
