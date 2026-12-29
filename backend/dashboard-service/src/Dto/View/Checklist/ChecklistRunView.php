<?php

declare(strict_types=1);

namespace App\Dto\View\Checklist;

use Nelmio\ApiDocBundle\Attribute\Model;
use OpenApi\Attributes as OA;

/** Run record (ChecklistRecords::run). `templateTitle` also names the template in the run trash (UX A10). */
#[OA\Schema(required: ['id', 'templateId', 'templateTitle', 'title', 'status', 'startedByUserId', 'startedAt', 'version'])]
class ChecklistRunView
{
    public string $id;
    #[OA\Property(description: 'null after the template was purged from the trash.')]
    public ?string $templateId;
    public string $templateTitle;
    public string $templateOwnerUserId;
    public int $templateVersionAtStart;
    public string $title;
    #[OA\Property(enum: ['in_progress', 'completed', 'abandoned'])]
    public string $status;
    public string $startedByUserId;
    #[OA\Property(format: 'date-time')]
    public ?string $startedAt;
    #[OA\Property(description: 'Device time, informational only.', format: 'date-time')]
    public ?string $clientStartedAt;
    public ?string $completedByUserId;
    #[OA\Property(format: 'date-time')]
    public ?string $completedAt;
    public ?int $missingRequiredCount;
    #[OA\Property(enum: ['server', 'client'])]
    public string $snapshotSource;
    public int $itemCount;
    public int $checkedCount;
    public int $skippedCount;
    public int $missingRequiredNow;
    public int $version;
    #[OA\Property(format: 'date-time')]
    public ?string $updatedAt;
    public string $updatedByUserId;
    #[OA\Property(format: 'date-time')]
    public ?string $deletedAt;
    public ?string $deletedByUserId;
    /** @var list<ChecklistParticipantView>|null */
    #[OA\Property(description: 'Frozen participants after the template purge; null otherwise.', type: 'array', items: new OA\Items(ref: new Model(type: ChecklistParticipantView::class)), nullable: true)]
    public ?array $participants;
}
