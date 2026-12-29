<?php

declare(strict_types=1);

namespace App\Dto\View\Checklist;

use Nelmio\ApiDocBundle\Attribute\Model;
use OpenApi\Attributes as OA;

#[OA\Schema(required: ['changes', 'cursor', 'hasMore'])]
class ChecklistChangesView
{
    /** @var list<ChecklistChangeView> */
    #[OA\Property(type: 'array', items: new OA\Items(ref: new Model(type: ChecklistChangeView::class)))]
    public array $changes;
    #[OA\Property(description: 'Opaque, signed; send it back unchanged. null with resetRequired.', nullable: true)]
    public ?string $cursor;
    public bool $hasMore;
    #[OA\Property(description: 'Cursor older than 90 days or below the purged log: push, drop the local copy, download again from cursor null.')]
    public ?bool $resetRequired;
    #[OA\Property(description: 'First page of a full download only: upper estimate of the records (UX A7).')]
    public ?int $estimatedTotal;
}
