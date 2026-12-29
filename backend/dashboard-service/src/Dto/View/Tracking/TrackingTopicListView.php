<?php

declare(strict_types=1);

namespace App\Dto\View\Tracking;

use Nelmio\ApiDocBundle\Attribute\Model;
use OpenApi\Attributes as OA;

/** All topics of the instance (OpenAPI only). */
#[OA\Schema(required: ['items'])]
final class TrackingTopicListView
{
    /** @var list<TrackingTopicView> */
    #[OA\Property(type: 'array', items: new OA\Items(ref: new Model(type: TrackingTopicView::class)))]
    public array $items;
}
