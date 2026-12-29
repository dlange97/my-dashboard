<?php

declare(strict_types=1);

namespace App\Dto\View\Tracking;

use OpenApi\Attributes as OA;

/** Free calls of a key in the current day or month, UTC (OpenAPI only). */
#[OA\Schema(required: ['used', 'limit', 'period', 'resetsAt'])]
final class TrackingQuotaView
{
    public int $used;
    public int $limit;
    #[OA\Property(enum: ['day', 'month'])]
    public string $period;
    #[OA\Property(format: 'date-time')]
    public string $resetsAt;
}
