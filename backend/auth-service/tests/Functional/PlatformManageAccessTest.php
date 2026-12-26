<?php

declare(strict_types=1);

namespace App\Tests\Functional;

use App\Entity\RoleDefinition;
use PHPUnit\Framework\Attributes\DataProvider;

/**
 * SEC-02 / SEC-11: global resources (role definitions, session settings, security log) are written
 * only with `platform.manage`. Matrix: no token, plain user, manager, administrator of the
 * instance (not enough), platform operator, administrator of ANOTHER instance.
 */
final class PlatformManageAccessTest extends AuthApiTestCase
{
    /** @return iterable<string, array{string, string}> */
    public static function writeRoutes(): iterable
    {
        yield 'role create' => ['POST', '/auth/roles'];
        yield 'role update' => ['PUT', '/auth/roles/{role}'];
        yield 'role delete' => ['DELETE', '/auth/roles/{role}'];
        yield 'session create' => ['POST', '/auth/settings/jwt-session'];
        yield 'session update' => ['PUT', '/auth/settings/jwt-session/{setting}'];
        yield 'session delete' => ['DELETE', '/auth/settings/jwt-session/{setting}'];
        yield 'security log clear' => ['DELETE', '/auth/admin/security-log/clear'];
    }

    #[DataProvider('writeRoutes')]
    public function testOnlyThePlatformOperatorWritesGlobalResources(string $method, string $uri): void
    {
        $this->member('user@alpha.test', ['ROLE_USER']);
        $this->member('mgr@alpha.test', ['ROLE_MANAGER']);
        $this->member('admin@alpha.test', ['ROLE_ADMIN']);
        $this->member('ops@alpha.test', ['ROLE_ADMIN', 'ROLE_PLATFORM']);
        $other = $this->createInstance('beta');
        $this->member('admin-b@beta.test', ['ROLE_ADMIN'], $other);

        $this->customRole('ROLE_CUSTOM', ['todos.view']);
        $roleId = (int) $this->em()->getConnection()->fetchOne("SELECT id FROM role_definition WHERE slug = 'ROLE_CUSTOM'");
        $settingId = $this->createSession('Spare');
        $this->createSession('Keep');

        $uri = str_replace(['{role}', '{setting}'], [(string) $roleId, (string) $settingId], $uri);
        $body = match (true) {
            str_starts_with($uri, '/auth/roles') && $method !== 'DELETE' => ['name' => 'Renamed', 'slug' => 'ROLE_NEW_ONE', 'permissions' => ['todos.view']],
            str_starts_with($uri, '/auth/settings') && $method !== 'DELETE' => ['name' => 'X', 'ttlDays' => 7],
            default => null,
        };

        // 401 without a token.
        $this->client->request($method, $uri, server: ['CONTENT_TYPE' => 'application/json'], content: $body === null ? null : json_encode($body));
        self::assertSame(401, $this->client->getResponse()->getStatusCode());

        foreach (['user@alpha.test', 'mgr@alpha.test', 'admin@alpha.test'] as $email) {
            $response = $this->call($this->tokenFor($email), $method, $uri, $body);
            self::assertSame(403, $response->getStatusCode(), $email . ' ' . $response->getContent());
            self::assertStringContainsString('platform.manage', (string) $this->json($response)['detail']);
        }
        // An administrator of another instance has no say either (SEC-02: the original attack).
        self::assertSame(403, $this->call($this->tokenFor('admin-b@beta.test'), $method, $uri, $body, $other)->getStatusCode());

        // A custom role with settings.manage does not help.
        $this->customRole('ROLE_SETMGR', ['settings.view', 'settings.manage', 'users.view']);
        $this->member('custom@alpha.test', ['ROLE_SETMGR']);
        self::assertSame(403, $this->call($this->tokenFor('custom@alpha.test'), $method, $uri, $body)->getStatusCode());

        $this->assertNothingChanged($roleId);

        $ok = $this->call($this->tokenFor('ops@alpha.test'), $method, $uri, $body);
        self::assertContains($ok->getStatusCode(), [200, 201, 204], (string) $ok->getContent());
    }

    public function testReadingRolesStaysUnderSettingsView(): void
    {
        $this->member('user@alpha.test', ['ROLE_USER']);
        $this->member('mgr@alpha.test', ['ROLE_MANAGER']);
        $this->member('admin@alpha.test', ['ROLE_ADMIN']);

        self::assertSame(403, $this->call($this->tokenFor('user@alpha.test'), 'GET', '/auth/roles')->getStatusCode());
        self::assertSame(200, $this->call($this->tokenFor('mgr@alpha.test'), 'GET', '/auth/roles')->getStatusCode());
        $admin = $this->tokenFor('admin@alpha.test');
        self::assertSame(200, $this->call($admin, 'GET', '/auth/roles')->getStatusCode());
        self::assertSame(200, $this->call($admin, 'GET', '/auth/settings/access')->getStatusCode());
        self::assertSame(200, $this->call($admin, 'GET', '/auth/settings/jwt-session')->getStatusCode());
        // Session settings are administrator-only to read.
        self::assertSame(403, $this->call($this->tokenFor('mgr@alpha.test'), 'GET', '/auth/settings/jwt-session')->getStatusCode());
    }

    public function testPlatformPermissionIsNotInTheCatalogueAndNotAssignableToRoles(): void
    {
        $this->member('ops@alpha.test', ['ROLE_ADMIN', 'ROLE_PLATFORM']);
        $token = $this->tokenFor('ops@alpha.test');

        $access = $this->json($this->call($token, 'GET', '/auth/settings/access'));
        self::assertNotContains('platform.manage', $access['permissions']);
        self::assertContains('integrations.manage', $access['permissions']);
        self::assertNotContains('ROLE_PLATFORM', $access['roles']);

        $created = $this->call($token, 'POST', '/auth/roles', ['name' => 'Sneaky', 'slug' => 'ROLE_SNEAKY', 'permissions' => ['platform.manage', 'todos.view']]);
        self::assertSame(201, $created->getStatusCode(), (string) $created->getContent());
        self::assertSame(['todos.view'], $this->json($created)['permissions']);

        $reserved = $this->call($token, 'POST', '/auth/roles', ['name' => 'Platform', 'slug' => 'ROLE_PLATFORM', 'permissions' => ['todos.view']]);
        self::assertSame(409, $reserved->getStatusCode());
    }

    public function testStoredPlatformPermissionInARoleDefinitionGrantsNothing(): void
    {
        // Defence in depth: even a row edited in the database cannot hand out the platform permission.
        $this->customRole('ROLE_ROGUE', ['todos.view', 'platform.manage']);
        $this->member('rogue@alpha.test', ['ROLE_ROGUE']);

        $me = $this->json($this->call($this->tokenFor('rogue@alpha.test'), 'GET', '/auth/me'))['user'];

        self::assertContains('todos.view', $me['permissions']);
        self::assertNotContains('platform.manage', $me['permissions']);
    }

    public function testIntegrationsManageBelongsToTheAdministratorRoleOnly(): void
    {
        foreach (['ROLE_ADMIN' => true, 'ROLE_MANAGER' => false, 'ROLE_EDITOR' => false, 'ROLE_USER' => false] as $role => $has) {
            $email = strtolower($role) . '@alpha.test';
            $this->member($email, [$role]);
            $permissions = $this->json($this->call($this->tokenFor($email), 'GET', '/auth/me'))['user']['permissions'];
            self::assertSame($has, in_array('integrations.manage', $permissions, true), $role);
            self::assertNotContains('platform.manage', $permissions, $role . ' must not get the platform permission');
        }

        $stored = (string) $this->em()->getConnection()->fetchOne("SELECT permissions FROM role_definition WHERE slug = 'ROLE_ADMIN'");
        self::assertStringContainsString('integrations.manage', $stored);
        self::assertStringNotContainsString('platform.manage', $stored);
    }

    public function testSecurityLogIsReadableByThePlatformOperatorOnly(): void
    {
        $conn = $this->em()->getConnection();
        $conn->executeStatement('DELETE FROM rate_limit_log');
        foreach (range(1, 4) as $i) {
            $conn->insert('rate_limit_log', ['ip' => '10.0.0.' . $i, 'path' => '/auth/login', 'method' => 'POST', 'instance_id' => null, 'is_sensitive' => 1, 'user_agent' => 'phpunit', 'created_at' => '2026-12-16 10:0' . $i . ':00']);
        }
        $this->member('admin@alpha.test', ['ROLE_ADMIN']);
        $this->member('ops@alpha.test', ['ROLE_ADMIN', 'ROLE_PLATFORM']);

        self::assertSame(401, $this->noAuth('GET', '/auth/admin/security-log')->getStatusCode());
        self::assertSame(403, $this->call($this->tokenFor('admin@alpha.test'), 'GET', '/auth/admin/security-log')->getStatusCode());

        // SEC-11: LIMIT/OFFSET are bound as integers (this used to be a 500).
        $page = $this->call($this->tokenFor('ops@alpha.test'), 'GET', '/auth/admin/security-log?perPage=3&page=2');
        self::assertSame(200, $page->getStatusCode(), (string) $page->getContent());
        $body = $this->json($page);
        self::assertSame(4, $body['total']);
        self::assertCount(1, $body['items']);
    }

    private function noAuth(string $method, string $uri): \Symfony\Component\HttpFoundation\Response
    {
        $this->client->request($method, $uri, server: ['HTTP_ACCEPT' => 'application/json']);

        return $this->client->getResponse();
    }

    private function createSession(string $name): int
    {
        $conn = $this->em()->getConnection();
        $conn->insert('jwt_session_setting', ['name' => $name, 'ttl_seconds' => 3600, 'created_at' => '2026-12-16 10:00:00', 'updated_at' => '2026-12-16 10:00:00']);

        return (int) $conn->lastInsertId();
    }

    private function assertNothingChanged(int $roleId): void
    {
        $role = $this->em()->getConnection()->fetchAssociative('SELECT name, slug, permissions FROM role_definition WHERE id = ?', [$roleId]);
        self::assertSame('ROLE_CUSTOM', $role['slug']);
        self::assertSame('ROLE_CUSTOM', $role['name']);
        self::assertSame(2, (int) $this->em()->getConnection()->fetchOne('SELECT COUNT(*) FROM jwt_session_setting'));
    }
}
