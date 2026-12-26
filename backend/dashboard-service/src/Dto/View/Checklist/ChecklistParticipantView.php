<?php

declare(strict_types=1);

namespace App\Dto\View\Checklist;

use OpenApi\Attributes as OA;

/** UX A1: a participant with the name known to the checklists (null = unknown user). */
#[OA\Schema(required: ['userId', 'displayName', 'initials'])]
final class ChecklistParticipantView
{
    public string $userId;
    public ?string $displayName;
    public ?string $initials;
}
