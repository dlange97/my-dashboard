<?php

declare(strict_types=1);

namespace App\Dto\View\Checklist;

use Nelmio\ApiDocBundle\Attribute\Model;
use OpenApi\Attributes as OA;

/** Template record (ChecklistRecords::template): REST list item and `data` of a template change. */
#[OA\Schema(required: ['id', 'title', 'description', 'ownerUserId', 'version', 'itemCount', 'sectionCount', 'activeRunCount', 'lastRun', 'shareCount', 'participants'])]
class ChecklistTemplateView
{
    #[OA\Property(format: 'uuid')]
    public string $id;
    public string $title;
    public ?string $description;
    public string $ownerUserId;
    #[OA\Property(description: 'Grows with every change of the template, its sections and items (run.start snapshot check, ETag).')]
    public int $version;
    #[OA\Property(format: 'date-time')]
    public ?string $createdAt;
    #[OA\Property(format: 'date-time')]
    public ?string $updatedAt;
    public string $updatedByUserId;
    #[OA\Property(description: 'Set while the template is in the trash (K6).', format: 'date-time')]
    public ?string $deletedAt;
    public ?string $deletedByUserId;
    public int $itemCount;
    public int $sectionCount;
    public int $activeRunCount;
    #[OA\Property(ref: new Model(type: ChecklistLastRunView::class), nullable: true)]
    public ?ChecklistLastRunView $lastRun;
    public int $shareCount;
    /** @var list<string>|null */
    #[OA\Property(description: 'Owner only; null for recipients.', type: 'array', items: new OA\Items(type: 'string'), nullable: true)]
    public ?array $sharedWithUserIds;
    /** @var list<ChecklistParticipantView> */
    #[OA\Property(type: 'array', items: new OA\Items(ref: new Model(type: ChecklistParticipantView::class)))]
    public array $participants;
}
