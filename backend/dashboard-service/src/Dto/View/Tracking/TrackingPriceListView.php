<?php

declare(strict_types=1);

namespace App\Dto\View\Tracking;

use Nelmio\ApiDocBundle\Attribute\Model;
use OpenApi\Attributes as OA;

/** Price history of a result, newest first, at most 50 (OpenAPI only). */
#[OA\Schema(required: ['items'])]
final class TrackingPriceListView
{
    /** @var list<TrackingPricePointView> */
    #[OA\Property(type: 'array', items: new OA\Items(ref: new Model(type: TrackingPricePointView::class)))]
    public array $items;
}
