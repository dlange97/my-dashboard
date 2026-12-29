<?php

declare(strict_types=1);

namespace App\Dto\View\Checklist;

use OpenApi\Attributes as OA;

#[OA\Schema(required: ['id', 'templateId', 'sectionId', 'text', 'note', 'required', 'position', 'version'])]
final class ChecklistItemView
{
    public string $id;
    public string $templateId;
    #[OA\Property(description: 'null = default section.')]
    public ?string $sectionId;
    public string $text;
    public ?string $note;
    public bool $required;
    public string $position;
    public int $version;
    #[OA\Property(format: 'date-time')]
    public ?string $updatedAt;
    public string $updatedByUserId;
}
