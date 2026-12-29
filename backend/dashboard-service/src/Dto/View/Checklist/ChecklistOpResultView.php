<?php

declare(strict_types=1);

namespace App\Dto\View\Checklist;

use OpenApi\Attributes as OA;

#[OA\Schema(required: ['opId', 'status'])]
final class ChecklistOpResultView
{
    public string $opId;
    #[OA\Property(enum: ['applied', 'noop', 'conflict', 'rejected'])]
    public string $status;
    #[OA\Property(enum: ['unsupported_op', 'instance_mismatch', 'validation_failed', 'not_found', 'access_revoked', 'forbidden', 'deleted', 'conflict_id', 'op_id_reused', 'dependency_failed', 'limit_exceeded', 'run_not_in_progress', 'not_ad_hoc'])]
    public ?string $code;
    // The set grows with new quotas: an extensible enum, clients show a generic message for an unknown value.
    #[OA\Property(description: 'limit_exceeded only (UX A8). Known values: templates, sections, items, activeRuns, runHistory, dailyStarts, adHoc, runItems, recipients, runEvents; more may be added.', x: ['extensible-enum' => ['templates', 'sections', 'items', 'activeRuns', 'runHistory', 'dailyStarts', 'adHoc', 'runItems', 'recipients', 'runEvents']])]
    public ?string $limit;
    /** @var list<array<string, mixed>>|null */
    #[OA\Property(description: 'validation_failed: `{propertyPath, message, max?, min?}` (UX A9), never the value.', type: 'array', items: new OA\Items(type: 'object', additionalProperties: true), nullable: true)]
    public ?array $violations;
    /** @var array<string, mixed>|null */
    #[OA\Property(description: 'Current record `{entityType, entityId, version, data, rootId}` for conflict/rejected, only with current access (UX A3).', type: 'object', additionalProperties: true, nullable: true)]
    public ?array $current;
}
