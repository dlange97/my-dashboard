<?php

declare(strict_types=1);

namespace App\Dto\View\Checklist;

use OpenApi\Attributes as OA;

#[OA\Schema(required: ['id', 'status', 'startedAt', 'completedAt'])]
final class ChecklistLastRunView
{
    public string $id;
    #[OA\Property(enum: ['in_progress', 'completed', 'abandoned'])]
    public string $status;
    #[OA\Property(format: 'date-time')]
    public ?string $startedAt;
    #[OA\Property(format: 'date-time')]
    public ?string $completedAt;
}
