<?php

declare(strict_types=1);

namespace App\Tests\Functional;

use App\Entity\User;
use App\Security\PermissionService;
use PHPUnit\Framework\Attributes\DataProvider;

/**
 * SEC-01: a role can only be handed out with `users.assign_roles` and never above the actor's own
 * permissions; no API path grants or takes away the platform role.
 */
final class RoleGrantEscalationTest extends AuthApiTestCase
{
    public function testManagerCannotCreateAdminAccount(): void
    {
        $this->member('mgr@alpha.test', ['ROLE_MANAGER']);
        $token = $this->tokenFor('mgr@alpha.test');

        $response = $this->call($token, 'POST', '/auth/users', ['email' => 'esc@alpha.test', 'password' => 'Secret123!', 'role' => 'ROLE_ADMIN']);

        self::assertSame(403, $response->getStatusCode(), (string) $response->getContent());
        self::assertStringContainsString('users.assign_roles', (string) $this->json($response)['detail']);
        self::assertNull($this->em()->getRepository(User::class)->findOneBy(['email' => 'esc@alpha.test']));
    }

    public function testManagerCannotInviteAdminButCanCreateDefaultRoleAndInviteUser(): void
    {
        $this->member('mgr@alpha.test', ['ROLE_MANAGER']);
        $token = $this->tokenFor('mgr@alpha.test');

        $invite = $this->call($token, 'POST', '/auth/users', ['email' => 'inv@alpha.test', 'inviteUser' => true, 'role' => 'ROLE_ADMIN']);
        self::assertSame(403, $invite->getStatusCode());
        self::assertNull($this->em()->getRepository(User::class)->findOneBy(['email' => 'inv@alpha.test']));

        // Even a role below Manager needs users.assign_roles: only the default role is free.
        $editor = $this->call($token, 'POST', '/auth/users', ['email' => 'ed@alpha.test', 'password' => 'Secret123!', 'role' => 'ROLE_EDITOR']);
        self::assertSame(403, $editor->getStatusCode());

        self::assertSame(201, $this->call($token, 'POST', '/auth/users', ['email' => 'u1@alpha.test', 'password' => 'Secret123!', 'role' => 'ROLE_USER'])->getStatusCode());
        self::assertSame(201, $this->call($token, 'POST', '/auth/users', ['email' => 'u2@alpha.test', 'password' => 'Secret123!'])->getStatusCode());
        self::assertSame(201, $this->call($token, 'POST', '/auth/users', ['email' => 'u3@alpha.test', 'inviteUser' => true])->getStatusCode());
    }

    public function testAdministratorCanGrantAnySupportedRole(): void
    {
        $this->member('admin@alpha.test', ['ROLE_ADMIN']);
        $token = $this->tokenFor('admin@alpha.test');

        $created = $this->call($token, 'POST', '/auth/users', ['email' => 'adm2@alpha.test', 'password' => 'Secret123!', 'role' => 'ROLE_ADMIN']);

        self::assertSame(201, $created->getStatusCode(), (string) $created->getContent());
        self::assertSame(201, $this->call($token, 'POST', '/auth/users', ['email' => 'inv2@alpha.test', 'inviteUser' => true, 'role' => 'ROLE_MANAGER'])->getStatusCode());
    }

    public function testRoleAboveOwnPermissionsIsRefusedEvenWithAssignRoles(): void
    {
        // Everything a ROLE_USER can do plus user management, but no settings.manage / integrations.manage.
        $this->customRole('ROLE_HR', ['dashboard.view', 'todos.view', 'todos.manage', 'shopping.view', 'shopping.manage', 'events.view', 'events.manage', 'map.view', 'routes.manage', 'notes.view', 'notes.manage', 'checklists.view', 'checklists.manage', 'tracking.view', 'tracking.annotate', 'users.view', 'users.create', 'users.assign_roles']);
        $this->member('hr@alpha.test', ['ROLE_HR']);
        $victim = $this->member('victim@alpha.test', ['ROLE_USER']);
        $token = $this->tokenFor('hr@alpha.test');

        $create = $this->call($token, 'POST', '/auth/users', ['email' => 'x@alpha.test', 'password' => 'Secret123!', 'role' => 'ROLE_ADMIN']);
        self::assertSame(403, $create->getStatusCode());
        self::assertStringContainsString('more permissions', (string) $this->json($create)['detail']);

        self::assertSame(403, $this->call($token, 'PATCH', '/auth/users/' . $victim . '/role', ['role' => 'ROLE_ADMIN'])->getStatusCode());
        self::assertSame(403, $this->call($token, 'PATCH', '/auth/users/' . $victim, ['role' => 'ROLE_MANAGER'])->getStatusCode());
        self::assertSame(['ROLE_USER'], $this->storedRoles('victim@alpha.test'));

        // A role it fully covers is fine.
        self::assertSame(200, $this->call($token, 'PATCH', '/auth/users/' . $victim . '/role', ['role' => 'ROLE_HR'])->getStatusCode());
        self::assertSame(['ROLE_HR'], $this->storedRoles('victim@alpha.test'));
    }

    public function testUserWithoutAssignRolesCannotUseRoleEndpoints(): void
    {
        $this->member('mgr@alpha.test', ['ROLE_MANAGER']);
        $victim = $this->member('victim@alpha.test', ['ROLE_USER']);
        $token = $this->tokenFor('mgr@alpha.test');

        self::assertSame(403, $this->call($token, 'PATCH', '/auth/users/' . $victim . '/role', ['role' => 'ROLE_ADMIN'])->getStatusCode());
        self::assertSame(403, $this->call($token, 'PATCH', '/auth/users/' . $victim, ['role' => 'ROLE_ADMIN'])->getStatusCode());
        self::assertSame(['ROLE_USER'], $this->storedRoles('victim@alpha.test'));
    }

    public function testAdministratorCannotModifyOrDeactivatePlatformOperator(): void
    {
        $this->member('admin@alpha.test', ['ROLE_ADMIN']);
        $operator = $this->member('ops@alpha.test', ['ROLE_ADMIN', 'ROLE_PLATFORM']);
        $token = $this->tokenFor('admin@alpha.test');

        self::assertSame(403, $this->call($token, 'PATCH', '/auth/users/' . $operator . '/role', ['role' => 'ROLE_USER'])->getStatusCode());
        self::assertSame(403, $this->call($token, 'PATCH', '/auth/users/' . $operator, ['firstName' => 'X'])->getStatusCode());
        self::assertSame(403, $this->call($token, 'DELETE', '/auth/users/' . $operator)->getStatusCode());
        self::assertSame(['ROLE_ADMIN', 'ROLE_PLATFORM'], $this->storedRoles('ops@alpha.test'));
    }

    #[DataProvider('platformRoleAttempts')]
    public function testPlatformRoleIsNotAssignableThroughTheApi(string $actorRoles, string $path, string $method): void
    {
        $this->member('actor@alpha.test', explode(',', $actorRoles));
        $victim = $this->member('victim@alpha.test', ['ROLE_USER']);
        $token = $this->tokenFor('actor@alpha.test');

        $uri = str_replace('{id}', $victim, $path);
        $response = $path === '/auth/users'
            ? $this->call($token, $method, $uri, ['email' => 'p@alpha.test', 'password' => 'Secret123!', 'role' => PermissionService::ROLE_PLATFORM])
            : $this->call($token, $method, $uri, ['role' => PermissionService::ROLE_PLATFORM]);

        self::assertContains($response->getStatusCode(), [403, 422], (string) $response->getContent());
        self::assertSame(['ROLE_USER'], $this->storedRoles('victim@alpha.test'));
        self::assertNull($this->em()->getRepository(User::class)->findOneBy(['email' => 'p@alpha.test']));
    }

    /** @return iterable<string, array{string, string, string}> */
    public static function platformRoleAttempts(): iterable
    {
        foreach (['ROLE_ADMIN', 'ROLE_ADMIN,ROLE_PLATFORM'] as $actor) {
            yield "$actor create" => [$actor, '/auth/users', 'POST'];
            yield "$actor assign" => [$actor, '/auth/users/{id}/role', 'PATCH'];
            yield "$actor update" => [$actor, '/auth/users/{id}', 'PATCH'];
        }
    }

    public function testAssigningARoleKeepsThePlatformRoleOfTheTarget(): void
    {
        $this->member('ops@alpha.test', ['ROLE_ADMIN', 'ROLE_PLATFORM']);
        $other = $this->member('ops2@alpha.test', ['ROLE_MANAGER', 'ROLE_PLATFORM']);
        $token = $this->tokenFor('ops@alpha.test');

        $response = $this->call($token, 'PATCH', '/auth/users/' . $other . '/role', ['role' => 'ROLE_EDITOR']);

        self::assertSame(200, $response->getStatusCode(), (string) $response->getContent());
        self::assertSame(['ROLE_EDITOR', 'ROLE_PLATFORM'], $this->storedRoles('ops2@alpha.test'));
    }

    public function testPlatformRoleIsHiddenFromUserRolesButVisibleAsPermission(): void
    {
        $this->member('ops@alpha.test', ['ROLE_ADMIN', 'ROLE_PLATFORM']);
        $token = $this->tokenFor('ops@alpha.test');

        $me = $this->json($this->call($token, 'GET', '/auth/me'))['user'];

        self::assertNotContains('ROLE_PLATFORM', $me['roles']);
        self::assertContains('platform.manage', $me['permissions']);
    }

    /** @return list<string> */
    private function storedRoles(string $email): array
    {
        $this->em()->clear();
        $user = $this->em()->getRepository(User::class)->findOneBy(['email' => $email]);
        self::assertNotNull($user);

        return $user->getStoredRoles();
    }
}
