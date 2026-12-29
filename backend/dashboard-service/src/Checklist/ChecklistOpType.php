<?php

declare(strict_types=1);

namespace App\Checklist;

/**
 * Closed list of sync operations (C0 6.2, SR-C1). Every case maps explicitly to a permission and an access rule:
 * the `match` expressions have no default arm, so a new case without a decision does not pass static analysis or
 * ChecklistOpTypeTest. A type that is not a case is rejected (`unsupported_op`). Sharing, unsharing and restoring
 * are REST only and deliberately not here (SR-C3).
 */
enum ChecklistOpType: string
{
    case TemplateCreate = 'template.create';
    case TemplateUpdate = 'template.update';
    case TemplateDelete = 'template.delete';
    case SectionCreate = 'section.create';
    case SectionUpdate = 'section.update';
    case SectionMove = 'section.move';
    case SectionDelete = 'section.delete';
    case ItemCreate = 'item.create';
    case ItemUpdate = 'item.update';
    case ItemMove = 'item.move';
    case ItemDelete = 'item.delete';
    case RunStart = 'run.start';
    case RunUpdate = 'run.update';
    case RunComplete = 'run.complete';
    case RunAbandon = 'run.abandon';
    case RunReopen = 'run.reopen';
    case RunDelete = 'run.delete';
    case RunItemSetState = 'run_item.set_state';
    case RunItemCreate = 'run_item.create';
    case RunItemUpdate = 'run_item.update';
    case RunItemDelete = 'run_item.delete';

    public const PERMISSION_VIEW = 'checklists.view';
    public const PERMISSION_MANAGE = 'checklists.manage';

    /** Only ticking, completing and abandoning need no more than `view` (C0 §3, analogy K8). */
    public function permission(): string
    {
        return match ($this) {
            self::RunItemSetState, self::RunComplete, self::RunAbandon => self::PERMISSION_VIEW,
            self::TemplateCreate, self::TemplateUpdate, self::TemplateDelete,
            self::SectionCreate, self::SectionUpdate, self::SectionMove, self::SectionDelete,
            self::ItemCreate, self::ItemUpdate, self::ItemMove, self::ItemDelete,
            self::RunStart, self::RunUpdate, self::RunReopen, self::RunDelete,
            self::RunItemCreate, self::RunItemUpdate, self::RunItemDelete => self::PERMISSION_MANAGE,
        };
    }

    public function access(): AccessRule
    {
        return match ($this) {
            self::TemplateCreate => AccessRule::None,
            self::TemplateDelete => AccessRule::TemplateOwner,
            self::TemplateUpdate, self::SectionCreate, self::SectionUpdate, self::SectionMove, self::SectionDelete,
            self::ItemCreate, self::ItemUpdate, self::ItemMove, self::ItemDelete, self::RunStart => AccessRule::Template,
            self::RunUpdate, self::RunComplete, self::RunAbandon, self::RunReopen,
            self::RunItemSetState, self::RunItemCreate, self::RunItemUpdate, self::RunItemDelete => AccessRule::Run,
            self::RunDelete => AccessRule::RunDelete,
        };
    }

    /** The entity type the operation's `entityId` names (also the type of `current` in a result). */
    public function entityType(): string
    {
        return match ($this) {
            self::TemplateCreate, self::TemplateUpdate, self::TemplateDelete => 'template',
            self::SectionCreate, self::SectionUpdate, self::SectionMove, self::SectionDelete => 'section',
            self::ItemCreate, self::ItemUpdate, self::ItemMove, self::ItemDelete => 'item',
            self::RunStart, self::RunUpdate, self::RunComplete, self::RunAbandon, self::RunReopen, self::RunDelete => 'run',
            self::RunItemSetState, self::RunItemCreate, self::RunItemUpdate, self::RunItemDelete => 'run_item',
        };
    }

    /** Creates a record with a client id: INSERT only, never an upsert (SR-C7). */
    public function isCreate(): bool
    {
        return match ($this) {
            self::TemplateCreate, self::SectionCreate, self::ItemCreate, self::RunStart, self::RunItemCreate => true,
            self::TemplateUpdate, self::TemplateDelete, self::SectionUpdate, self::SectionMove, self::SectionDelete,
            self::ItemUpdate, self::ItemMove, self::ItemDelete, self::RunUpdate, self::RunComplete, self::RunAbandon,
            self::RunReopen, self::RunDelete, self::RunItemSetState, self::RunItemUpdate, self::RunItemDelete => false,
        };
    }
}
