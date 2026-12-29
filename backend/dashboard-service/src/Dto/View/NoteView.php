<?php

declare(strict_types=1);

namespace App\Dto\View;

use OpenApi\Attributes as OA;

/** Response model (OpenAPI only) of NoteService::serialize(); kept in sync by ViewContractTest. */
#[OA\Schema(required: ['id', 'version', 'title', 'content', 'color', 'ownerId', 'sharedWithUserIds'])]
final class NoteView
{
    public int $id;
    /** L2 (SR-L18): change counter of this aggregate, +1 per committed change; live events carry the same number. */
    #[OA\Property(minimum: 1)]
    public int $version;
    public string $title;
    #[OA\Property(description: 'Sanitized HTML.')]
    public string $content;
    #[OA\Property(example: '#fef3c7')]
    public string $color;
    public string $ownerId;
    /** @var list<string> */
    public array $sharedWithUserIds;
    public ?string $createdBy;
    #[OA\Property(format: 'date-time')]
    public ?string $createdAt;
    #[OA\Property(format: 'date-time')]
    public ?string $updatedAt;
    #[OA\Property(description: 'Set when the note is in the trash (K6).', format: 'date-time')]
    public ?string $deletedAt;
}
