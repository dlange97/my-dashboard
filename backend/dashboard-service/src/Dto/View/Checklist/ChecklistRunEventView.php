<?php

declare(strict_types=1);

namespace App\Dto\View\Checklist;

use OpenApi\Attributes as OA;

#[OA\Schema(required: ['id', 'type', 'userId', 'serverAt'])]
final class ChecklistRunEventView
{
    public int $id;
    #[OA\Property(enum: ['run_started', 'item_state_changed', 'item_state_noop', 'item_added', 'item_updated', 'item_removed', 'run_status_changed', 'run_renamed', 'run_trashed', 'run_restored', 'op_conflict'])]
    public string $type;
    public ?string $runItemId;
    #[OA\Property(description: 'Previous state or status (no user text).')]
    public ?string $from;
    #[OA\Property(description: 'New state or status; `server`/`client` for run_started (snapshot source).')]
    public ?string $to;
    public string $userId;
    #[OA\Property(description: 'Server time: the only source of order (SR-C20).', format: 'date-time')]
    public ?string $serverAt;
    #[OA\Property(description: 'Device time, informational only.', format: 'date-time')]
    public ?string $clientAt;
    #[OA\Property(description: 'Only for the viewer\'s own events (SR-C19).')]
    public ?string $deviceId;
}
