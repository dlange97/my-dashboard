<?php

declare(strict_types=1);

namespace App\Dto\View\Tracking;

use OpenApi\Attributes as OA;

/** A tracked topic (OpenAPI only). */
#[OA\Schema(required: ['id', 'type', 'name', 'filters', 'schedule', 'pausedReason', 'nextRunAt', 'lastRunAt', 'version', 'newCount', 'priceChangeCount', 'lastRun'])]
final class TrackingTopicView
{
    public string $id;
    #[OA\Property(enum: ['real_estate', 'custom'])]
    public string $type;
    public string $name;
    /** @var array<string, mixed> */
    #[OA\Property(type: 'object')]
    public array $filters;
    #[OA\Property(enum: ['manual', 'daily', 'weekly'])]
    public string $schedule;
    public ?string $pausedReason;
    #[OA\Property(format: 'date-time')]
    public ?string $nextRunAt;
    #[OA\Property(format: 'date-time')]
    public ?string $lastRunAt;
    public int $version;
    public int $newCount;
    #[OA\Property(description: 'Results whose price changed since the current user last saw the topic.')]
    public int $priceChangeCount;
    public ?TrackingRunView $lastRun;
}
