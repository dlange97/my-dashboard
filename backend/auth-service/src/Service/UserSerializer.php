<?php

declare(strict_types=1);

namespace App\Service;

use App\Entity\User;
use App\Security\PermissionService;

final class UserSerializer
{
    public function __construct(
        private readonly PermissionService $permissionService,
    ) {
    }

    /** @return array<string, mixed> */
    public function serialize(User $user): array
    {
        $instances = $user->getInstanceIds();

        return [
            ...$this->serializeForList($user),
            'dashboardLayout' => $user->getDashboardLayout(),
            'permissions'     => $this->permissionService->getPermissionsForUser($user),
            // Same rule as the JWT claims (K4): instanceId only when the user has exactly one instance.
            'instanceId'      => count($instances) === 1 ? $instances[0] : null,
            'instances'       => $instances,
        ];
    }

    /** @return array<string, mixed> */
    public function serializeForList(User $user): array
    {
        return [
            'id'        => $user->getId(),
            'email'     => $user->getEmail(),
            'firstName' => $user->getFirstName(),
            'lastName'  => $user->getLastName(),
            // The platform role is not part of the assignable roles; `permissions` carries platform.manage.
            'roles'     => array_values(array_filter($user->getRoles(), static fn (string $r): bool => $r !== 'ROLE_PLATFORM')),
            'status'    => $user->getStatus(),
            'language'  => $user->getLanguage(),
            'createdAt' => $user->getCreatedAt()?->format('c'),
        ];
    }
}
