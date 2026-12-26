<?php

declare(strict_types=1);

namespace App\Checklist;

/** Types of `checklist_run_event` (C0 2.4). Values are states and statuses only, never user text (SR-C25). */
final class ChecklistRunEventType
{
    public const STARTED = 'run_started';
    public const STATE_CHANGED = 'item_state_changed';
    public const STATE_NOOP = 'item_state_noop';
    public const ITEM_ADDED = 'item_added';
    public const ITEM_UPDATED = 'item_updated';
    public const ITEM_REMOVED = 'item_removed';
    public const STATUS_CHANGED = 'run_status_changed';
    public const RENAMED = 'run_renamed';
    public const TRASHED = 'run_trashed';
    public const RESTORED = 'run_restored';
    public const CONFLICT = 'op_conflict';
}
