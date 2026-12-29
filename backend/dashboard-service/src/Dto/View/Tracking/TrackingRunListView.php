<?php

declare(strict_types=1);

namespace App\Dto\View\Tracking;

use Nelmio\ApiDocBundle\Attribute\Model;
use OpenApi\Attributes as OA;

/** A page of the checks of a topic, newest first (OpenAPI only). */
#[OA\Schema(required: ['items', 'total', 'page', 'perPage'])]
final class TrackingRunListView
{
    /** @var list<TrackingRunItemView> */
    #[OA\Property(type: 'array', items: new OA\Items(ref: new Model(type: TrackingRunItemView::class)))]
    public array $items;
    public int $total;
    public int $page;
    public int $perPage;
}
