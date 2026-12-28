<?php

declare(strict_types=1);

namespace App\Dto\View\Tracking;

use OpenApi\Attributes as OA;

/** Money of the current month in USD (OpenAPI only). */
#[OA\Schema(required: ['limitUsd', 'spentUsd', 'reservedUsd', 'month'])]
final class TrackingBudgetView
{
    public float $limitUsd;
    public float $spentUsd;
    public float $reservedUsd;
    public string $month;
}
