<?php

declare(strict_types=1);

namespace App\Dto\View\Checklist;

use Nelmio\ApiDocBundle\Attribute\Model;
use OpenApi\Attributes as OA;

#[OA\Schema(required: ['id', 'title', 'version', 'sections', 'items'])]
final class ChecklistTemplateDetailView extends ChecklistTemplateView
{
    /** @var list<ChecklistSectionView> */
    #[OA\Property(type: 'array', items: new OA\Items(ref: new Model(type: ChecklistSectionView::class)))]
    public array $sections;
    /** @var list<ChecklistItemView> */
    #[OA\Property(type: 'array', items: new OA\Items(ref: new Model(type: ChecklistItemView::class)))]
    public array $items;
}
