<?php

declare(strict_types=1);

namespace App\Dto\View\Tracking;

use Nelmio\ApiDocBundle\Attribute\Model;
use OpenApi\Attributes as OA;

/** Order of the keys and the monthly limit (OpenAPI only). */
#[OA\Schema(required: ['providers', 'budget', 'maxLimitUsd'])]
final class TrackingSettingsView
{
    /** @var list<TrackingProviderView> */
    #[OA\Property(type: 'array', items: new OA\Items(ref: new Model(type: TrackingProviderView::class)))]
    public array $providers;
    public TrackingBudgetView $budget;
    public float $maxLimitUsd;
}
