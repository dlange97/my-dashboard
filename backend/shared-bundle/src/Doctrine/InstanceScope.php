<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Doctrine;

/**
 * How the `instance` SQL filter treats an entity that has an `instanceId` field.
 */
enum InstanceScope: string
{
    /** Only rows of the current instance (default for every entity with `instanceId`). */
    case Strict = 'strict';

    /** Rows of the current instance plus rows without an instance (`instance_id IS NULL`). */
    case IncludeUnassigned = 'include_unassigned';

    /** Global data: the filter never applies (e.g. a catalogue with unique keys shared by all instances). */
    case Global = 'global';
}
