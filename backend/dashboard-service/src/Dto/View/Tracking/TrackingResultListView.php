<?php

declare(strict_types=1);

namespace App\Dto\View\Tracking;

use Nelmio\ApiDocBundle\Attribute\Model;
use OpenApi\Attributes as OA;

/** A page of results with the counters of the tabs (OpenAPI only). */
#[OA\Schema(required: ['items', 'listPages', 'counts', 'total', 'page', 'perPage'])]
final class TrackingResultListView
{
    /** @var list<TrackingResultView> */
    #[OA\Property(type: 'array', items: new OA\Items(ref: new Model(type: TrackingResultView::class)))]
    public array $items;
    /** @var list<TrackingResultView> */
    #[OA\Property(type: 'array', items: new OA\Items(ref: new Model(type: TrackingResultView::class)))]
    public array $listPages;
    /** @var array{new: int, all: int, saved: int, hidden: int} */
    #[OA\Property(type: 'object', properties: [new OA\Property(property: 'new', type: 'integer'), new OA\Property(property: 'all', type: 'integer'), new OA\Property(property: 'saved', type: 'integer'), new OA\Property(property: 'hidden', type: 'integer')])]
    public array $counts;
    public int $total;
    public int $page;
    public int $perPage;
}
