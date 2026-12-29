<?php

declare(strict_types=1);

namespace App\Dto\View\Tracking;

use OpenApi\Attributes as OA;

/** Checks of the current day (UTC) against the daily limits (OpenAPI only). */
#[OA\Schema(required: ['mine', 'mineLimit', 'household', 'householdLimit', 'resetsAt'])]
final class TrackingTodayView
{
    #[OA\Property(description: 'Checks the current user started by hand.')]
    public int $mine;
    public int $mineLimit;
    public int $household;
    public int $householdLimit;
    #[OA\Property(format: 'date-time')]
    public string $resetsAt;
}
