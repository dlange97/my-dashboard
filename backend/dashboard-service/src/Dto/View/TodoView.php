<?php

declare(strict_types=1);

namespace App\Dto\View;

use OpenApi\Attributes as OA;

/** Response model (OpenAPI only) of TodoService::serialize(); kept in sync by ViewContractTest. */
#[OA\Schema(required: ['id', 'version', 'text', 'done', 'ownerId', 'sharedWithUserIds', 'hasShoppingList', 'hasChecklistRun'])]
final class TodoView
{
    public int $id;
    /** L2 (SR-L18): change counter of this aggregate, +1 per committed change; live events carry the same number. */
    #[OA\Property(minimum: 1)]
    public int $version;
    public string $text;
    public bool $done;
    #[OA\Property(format: 'date')]
    public ?string $dueDate;
    public string $ownerId;
    /** @var list<string> */
    public array $sharedWithUserIds;
    /** Null when nothing is attached or the caller cannot see it (no access, no permission, in the trash). */
    public ?int $shoppingListId;
    public bool $hasShoppingList;
    /** Null when nothing is attached or the caller cannot see it (no access, no permission, in the trash). */
    #[OA\Property(format: 'uuid')]
    public ?string $checklistRunId;
    public bool $hasChecklistRun;
    public ?string $createdBy;
    #[OA\Property(format: 'date-time')]
    public ?string $createdAt;
    #[OA\Property(format: 'date-time')]
    public ?string $updatedAt;
    #[OA\Property(format: 'date-time')]
    public ?string $deletedAt;
}
