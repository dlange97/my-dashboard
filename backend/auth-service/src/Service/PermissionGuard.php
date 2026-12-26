<?php

declare(strict_types=1);

namespace App\Service;

use App\Entity\User;
use App\Security\PermissionService;
use Symfony\Component\HttpKernel\Exception\AccessDeniedHttpException;

final class PermissionGuard
{
    public function __construct(
        private readonly PermissionService $permissionService,
    ) {
    }

    public function ensure(User $user, string $permission): void
    {
        if ($this->permissionService->userHasPermission($user, $permission)) {
            return;
        }

        throw new AccessDeniedHttpException(sprintf('Forbidden. Missing permission: %s', $permission));
    }

    public function ensureAdmin(User $user): void
    {
        if (in_array(PermissionService::ROLE_ADMIN, $user->getRoles(), true)) {
            return;
        }

        throw new AccessDeniedHttpException('Forbidden. Admin role required.');
    }

    /** SEC-02: writes of global resources belong to the platform operator, not to an instance administrator. */
    public function ensurePlatform(User $user): void
    {
        $this->ensure($user, PermissionService::PERMISSION_PLATFORM_MANAGE);
    }

    /**
     * SEC-01: who may hand out which role.
     *
     * The default `ROLE_USER` can be given by anyone who may create users. Any other role needs
     * `users.assign_roles` AND must not carry a permission the actor does not have (no escalation).
     */
    public function ensureCanGrantRole(User $actor, string $role): void
    {
        if ($role === PermissionService::ROLE_USER) {
            return;
        }

        $this->ensure($actor, 'users.assign_roles');

        $missing = array_diff(
            $this->permissionService->getPermissionsForRoles([$role]),
            $this->permissionService->getPermissionsForUser($actor),
        );
        if ($missing !== []) {
            throw new AccessDeniedHttpException('Forbidden. You cannot grant a role with more permissions than your own.');
        }
    }

    /**
     * SEC-01: an actor may change (role, data, deactivation) only users whose permissions are
     * covered by their own, so a weaker account never edits a stronger one.
     */
    public function ensureCanManageUser(User $actor, User $target): void
    {
        if ($actor->getId() === $target->getId()) {
            return;
        }

        $missing = array_diff(
            $this->permissionService->getPermissionsForUser($target),
            $this->permissionService->getPermissionsForUser($actor),
        );
        if ($missing !== []) {
            throw new AccessDeniedHttpException('Forbidden. You cannot modify a user with more permissions than your own.');
        }
    }
}
