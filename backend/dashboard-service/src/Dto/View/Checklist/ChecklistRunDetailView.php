<?php

declare(strict_types=1);

namespace App\Dto\View\Checklist;

use Nelmio\ApiDocBundle\Attribute\Model;
use OpenApi\Attributes as OA;

#[OA\Schema(required: ['id', 'status', 'items'])]
final class ChecklistRunDetailView extends ChecklistRunView
{
    /** @var list<ChecklistRunItemView> */
    #[OA\Property(type: 'array', items: new OA\Items(ref: new Model(type: ChecklistRunItemView::class)))]
    public array $items;
}
