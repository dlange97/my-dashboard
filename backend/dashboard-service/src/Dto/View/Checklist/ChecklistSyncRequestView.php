<?php

declare(strict_types=1);

namespace App\Dto\View\Checklist;

use Nelmio\ApiDocBundle\Attribute\Model;
use OpenApi\Attributes as OA;

#[OA\Schema(required: ['cursor', 'ops'])]
final class ChecklistSyncRequestView
{
    #[OA\Property(description: 'Cursor of the last page; null = full download.', nullable: true)]
    public ?string $cursor;
    /** @var list<ChecklistOperationView> */
    #[OA\Property(type: 'array', maxItems: 200, items: new OA\Items(ref: new Model(type: ChecklistOperationView::class)))]
    public array $ops;
}
