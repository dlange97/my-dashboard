<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Live;

/**
 * Per-aggregate change counter (SR-L18, SR-L15): starts at 1, +1 on every committed change of the aggregate (for a
 * shopping list also on a change of one of its products). Never a global or per-instance counter. Returned by the API
 * as `version`; the live envelope carries the same number so a client can skip a refetch it already has.
 */
interface LiveVersionedInterface
{
    public function getVersion(): int;

    /** Called by LiveResourceListener only (inside the flush). */
    public function bumpVersion(): void;
}
