<?php

declare(strict_types=1);

namespace App\Dto\View\Checklist;

use OpenApi\Attributes as OA;

/** One entry of the change feed. `access_revoked` carries the template id only (no content, SR-C11). */
#[OA\Schema(required: ['kind', 'entityType', 'entityId'])]
final class ChecklistChangeView
{
    #[OA\Property(enum: ['upsert', 'delete', 'access_revoked'])]
    public string $kind;
    #[OA\Property(enum: ['template', 'section', 'item', 'run', 'run_item'])]
    public string $entityType;
    public string $entityId;
    public ?int $version;
    /** @var array<string, mixed>|null */
    #[OA\Property(description: 'Full record for upsert (ChecklistTemplateView, ChecklistSectionView, ChecklistItemView, ChecklistRunView, ChecklistRunItemView); `{reason: "purged"}` for access_revoked of a template purged from the trash.', type: 'object', additionalProperties: true, nullable: true)]
    public ?array $data;
    #[OA\Property(description: 'Template id (or the run id of a run whose template was purged): access_revoked drops every local record with this root.')]
    public ?string $rootId;
}
