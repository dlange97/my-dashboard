<?php

declare(strict_types=1);

namespace App\Dto\View\Tracking;

use Nelmio\ApiDocBundle\Attribute\Model;
use OpenApi\Attributes as OA;

/** What the Tracking screen needs (OpenAPI only). */
#[OA\Schema(required: ['enabled', 'providers', 'budget', 'maxTopics', 'today'])]
final class TrackingMetaView
{
    public bool $enabled;
    /** @var list<TrackingProviderView> */
    #[OA\Property(type: 'array', items: new OA\Items(ref: new Model(type: TrackingProviderView::class)))]
    public array $providers;
    public TrackingBudgetView $budget;
    public int $maxTopics;
    public TrackingTodayView $today;
}
