<?php

declare(strict_types=1);

namespace App\Dto\View\Checklist;

use Nelmio\ApiDocBundle\Attribute\Model;
use OpenApi\Attributes as OA;

#[OA\Schema(required: ['results', 'changes', 'cursor', 'hasMore'])]
final class ChecklistSyncResponseView extends ChecklistChangesView
{
    /** @var list<ChecklistOpResultView> */
    #[OA\Property(type: 'array', items: new OA\Items(ref: new Model(type: ChecklistOpResultView::class)))]
    public array $results;
    /** @var list<string>|null */
    #[OA\Property(description: 'Operations not processed within the time budget: no result, keep them queued.', type: 'array', items: new OA\Items(type: 'string'), nullable: true)]
    public ?array $deferred;
}
