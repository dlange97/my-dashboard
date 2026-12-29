<?php

declare(strict_types=1);

namespace App\Security;

use App\Entity\User;
use App\Repository\RoleDefinitionRepository;

class PermissionService
{
    public function __construct(
        private readonly ?RoleDefinitionRepository $roleRepo = null,
    ) {
    }

    public const ROLE_ADMIN = 'ROLE_ADMIN';
    public const ROLE_MANAGER = 'ROLE_MANAGER';
    public const ROLE_EDITOR = 'ROLE_EDITOR';
    public const ROLE_USER = 'ROLE_USER';

    /**
     * SEC-02: platform operator. Never assignable through the API (users, invitations, role editor):
     * only the `app:platform:grant` / `app:platform:revoke` console commands add or remove it.
     */
    public const ROLE_PLATFORM = 'ROLE_PLATFORM';

    /** Writes of GLOBAL resources: role definitions, translations, notification templates, session settings, security log. */
    public const PERMISSION_PLATFORM_MANAGE = 'platform.manage';

    /** W8: management of AI integrations of an instance (the feature itself is a separate step). */
    public const PERMISSION_INTEGRATIONS_MANAGE = 'integrations.manage';

    /** Roles outside the assignable catalogue (see ROLE_PLATFORM). */
    private const PLATFORM_ROLE_PERMISSIONS = [
        self::ROLE_PLATFORM => [self::PERMISSION_PLATFORM_MANAGE],
    ];

    private const ROLE_PERMISSIONS = [
        self::ROLE_ADMIN => [
            'dashboard.view',
            'todos.view',
            'todos.manage',
            'shopping.view',
            'shopping.manage',
            'events.view',
            'events.manage',
            'map.view',
            'routes.manage',
            'notes.view',
            'notes.manage',
            'checklists.view',
            'checklists.manage',
            'tracking.view',
            'tracking.annotate',
            'users.view',
            'users.create',
            'users.assign_roles',
            'settings.view',
            'settings.manage',
            self::PERMISSION_INTEGRATIONS_MANAGE,
            // Tracking: creating topics and running paid / quota bound checks spends the instance's keys.
            'tracking.manage',
        ],
        self::ROLE_MANAGER => [
            'dashboard.view',
            'todos.view',
            'todos.manage',
            'shopping.view',
            'shopping.manage',
            'events.view',
            'events.manage',
            'map.view',
            'routes.manage',
            'notes.view',
            'notes.manage',
            'checklists.view',
            'checklists.manage',
            'tracking.view',
            'tracking.annotate',
            'users.view',
            'users.create',
            'settings.view',
        ],
        self::ROLE_EDITOR => [
            'dashboard.view',
            'todos.view',
            'todos.manage',
            'shopping.view',
            'shopping.manage',
            'events.view',
            'events.manage',
            'map.view',
            'routes.manage',
            'notes.view',
            'notes.manage',
            'checklists.view',
            'checklists.manage',
            'tracking.view',
            'tracking.annotate',
        ],
        self::ROLE_USER => [
            'dashboard.view',
            'todos.view',
            'todos.manage',
            'shopping.view',
            'shopping.manage',
            'events.view',
            'events.manage',
            'map.view',
            'routes.manage',
            'notes.view',
            'notes.manage',
            'checklists.view',
            'checklists.manage',
            'tracking.view',
            'tracking.annotate',
        ],
    ];

    /** @return list<string> */
    public function getSupportedRoles(): array
    {
        $static = array_keys(self::ROLE_PERMISSIONS);
        if ($this->roleRepo === null) {
            return $static;
        }
        $custom = array_map(
            fn($r) => $r->getSlug(),
            array_filter($this->roleRepo->findAllOrdered(), fn($r) => !$r->isSystem()),
        );

        return array_values(array_unique([...$static, ...$custom]));
    }

    public function isPlatformRole(string $role): bool
    {
        return isset(self::PLATFORM_ROLE_PERMISSIONS[$role]);
    }

    /** Assignable roles only: the platform role is never "supported" for assignment. */
    public function isRoleSupported(string $role): bool
    {
        if ($this->isPlatformRole($role)) {
            return false;
        }

        if (isset(self::ROLE_PERMISSIONS[$role])) {
            return true;
        }
        if ($this->roleRepo !== null) {
            return $this->roleRepo->findBySlug($role) !== null;
        }
        return false;
    }

    /** @return list<string> */
    public function getAllPermissions(): array
    {
        $all = [];
        foreach (self::ROLE_PERMISSIONS as $permissions) {
            $all = [...$all, ...$permissions];
        }

        return array_values(array_unique($all));
    }

    /** @return array<string, list<string>> */
    public function getRolePermissionsMap(): array
    {
        $map = self::ROLE_PERMISSIONS;

        if ($this->roleRepo !== null) {
            foreach ($this->roleRepo->findAllOrdered() as $role) {
                if (!isset($map[$role->getSlug()])) {
                    $map[$role->getSlug()] = $role->getPermissions();
                }
            }
        }

        return $map;
    }

    /**
     * @param list<string> $roles
     * @return list<string>
     */
    public function getPermissionsForRoles(array $roles): array
    {
        $permissions = [];
        foreach ($roles as $role) {
            if (isset(self::ROLE_PERMISSIONS[$role])) {
                $permissions = [...$permissions, ...self::ROLE_PERMISSIONS[$role]];
                continue;
            }

            if (isset(self::PLATFORM_ROLE_PERMISSIONS[$role])) {
                $permissions = [...$permissions, ...self::PLATFORM_ROLE_PERMISSIONS[$role]];
                continue;
            }

            if ($this->roleRepo !== null) {
                $def = $this->roleRepo->findBySlug($role);
                if ($def !== null) {
                    // Defence in depth: a stored role definition never grants the platform permission.
                    $permissions = [
                        ...$permissions,
                        ...array_filter(
                            $def->getPermissions(),
                            static fn (string $p): bool => $p !== self::PERMISSION_PLATFORM_MANAGE,
                        ),
                    ];
                }
            }
        }

        return array_values(array_unique($permissions));
    }

    /** @return list<string> */
    public function getPermissionsForUser(User $user): array
    {
        return $this->getPermissionsForRoles($user->getStoredRoles());
    }

    public function userHasPermission(User $user, string $permission): bool
    {
        return in_array($permission, $this->getPermissionsForUser($user), true);
    }
}
