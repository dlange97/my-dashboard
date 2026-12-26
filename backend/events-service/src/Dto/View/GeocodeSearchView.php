<?php

declare(strict_types=1);

namespace App\Dto\View;

use Nelmio\ApiDocBundle\Attribute\Model;
use OpenApi\Attributes as OA;

/** Response model (OpenAPI only) of GET /events/geocode/search. */
#[OA\Schema(required: ['items', 'attribution', 'attributionUrl'])]
final class GeocodeSearchView
{
    /** @var list<GeocodeItemView> */
    #[OA\Property(type: 'array', items: new OA\Items(ref: new Model(type: GeocodeItemView::class)), maxItems: 5)]
    public array $items;
    #[OA\Property(description: 'ODbL attribution to show next to the results.', example: 'Dane © OpenStreetMap contributors, ODbL')]
    public string $attribution;
    #[OA\Property(example: 'https://www.openstreetmap.org/copyright')]
    public string $attributionUrl;
}
