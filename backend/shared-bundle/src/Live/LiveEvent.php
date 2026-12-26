<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Live;

/**
 * Event catalogue of the live updates (requirements 2026-12-25, section 2; SR-L15). E14 and E15 do not exist (K34,
 * K35, SR-L05): settings, templates, platform data and translations refresh when the screen is opened.
 */
enum LiveEvent: string
{
    case ResourceCreated = 'ResourceCreated';                   // E1
    case ResourceUpdated = 'ResourceUpdated';                   // E2 (resourceId null = bulk: refetch the view)
    case ResourceDeleted = 'ResourceDeleted';                   // E3
    case ResourceRestored = 'ResourceRestored';                 // E4
    case ResourceAccessGranted = 'ResourceAccessGranted';       // E5
    case ResourceAccessRevoked = 'ResourceAccessRevoked';       // E6
    case ChecklistFeedAdvanced = 'ChecklistFeedAdvanced';       // E7
    case InboxChanged = 'InboxChanged';                         // E8
    case ProfileChanged = 'ProfileChanged';                     // E9
    case PermissionsChanged = 'PermissionsChanged';             // E10
    case MembershipChanged = 'MembershipChanged';               // E11
    case UserDeactivated = 'UserDeactivated';                   // E12
    case InstanceDirectoryChanged = 'InstanceDirectoryChanged'; // E13

    /** SR-L15 / D-L12 / K30: `actorId` only for content changes (E1-E5). */
    public function carriesActor(): bool
    {
        return match ($this) {
            self::ResourceCreated, self::ResourceUpdated, self::ResourceDeleted,
            self::ResourceRestored, self::ResourceAccessGranted => true,
            default => false,
        };
    }

    /** E7 has neither a resource id nor a version (the client only calls engine.sync()). */
    public function carriesResource(): bool
    {
        return $this !== self::ChecklistFeedAdvanced;
    }
}
