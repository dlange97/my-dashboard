<?php

declare(strict_types=1);

namespace App\Dto\View\Checklist;

use OpenApi\Attributes as OA;

#[OA\Schema(required: ['id', 'runId', 'text', 'required', 'position', 'adHoc', 'state', 'version'])]
final class ChecklistRunItemView
{
    public string $id;
    public string $runId;
    public ?string $sourceItemId;
    public ?string $sectionId;
    public ?string $sectionTitle;
    public string $text;
    public ?string $note;
    public bool $required;
    public string $position;
    public bool $adHoc;
    #[OA\Property(enum: ['unchecked', 'checked', 'skipped'])]
    public string $state;
    public ?string $stateChangedByUserId;
    #[OA\Property(format: 'date-time')]
    public ?string $stateChangedAt;
    #[OA\Property(format: 'date-time')]
    public ?string $clientStateChangedAt;
    public int $version;
    #[OA\Property(format: 'date-time')]
    public ?string $updatedAt;
    public string $updatedByUserId;
}
