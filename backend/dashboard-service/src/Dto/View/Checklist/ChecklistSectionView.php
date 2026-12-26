<?php

declare(strict_types=1);

namespace App\Dto\View\Checklist;

use OpenApi\Attributes as OA;

#[OA\Schema(required: ['id', 'templateId', 'title', 'position', 'version'])]
final class ChecklistSectionView
{
    public string $id;
    public string $templateId;
    public string $title;
    #[OA\Property(description: 'Lexicographic rank key [0-9A-Za-z]{1,64}, compared byte-wise.')]
    public string $position;
    public int $version;
    #[OA\Property(format: 'date-time')]
    public ?string $updatedAt;
    public string $updatedByUserId;
}
