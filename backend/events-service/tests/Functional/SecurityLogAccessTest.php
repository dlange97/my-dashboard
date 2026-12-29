<?php

declare(strict_types=1);

namespace App\Tests\Functional;

/** SEC-11: the security log is global, so reading and clearing it needs `platform.manage`. */
final class SecurityLogAccessTest extends EventsWebTestCase
{
    public function testOnlyThePlatformPermissionOpensTheLog(): void
    {
        $conn = $this->em()->getConnection();
        $conn->executeStatement('DELETE FROM rate_limit_log');
        for ($i = 1; $i <= 4; $i++) {
            $conn->insert('rate_limit_log', ['ip' => '10.0.0.' . $i, 'path' => '/events/x', 'method' => 'GET', 'instance_id' => null, 'is_sensitive' => 0, 'user_agent' => 'phpunit', 'created_at' => '2026-12-16 10:0' . $i . ':00']);
        }

        $this->client->request('GET', '/events/admin/security-log');
        self::assertSame(401, $this->client->getResponse()->getStatusCode());

        $admin = $this->token('adm', [...self::ALL_PERMISSIONS, 'settings.view', 'settings.manage', 'users.assign_roles']);
        self::assertSame(403, $this->api('GET', '/events/admin/security-log', $admin)->getStatusCode());
        self::assertSame(403, $this->api('DELETE', '/events/admin/security-log/clear', $admin)->getStatusCode());
        self::assertSame(403, $this->api('GET', '/events/admin/security-log', $this->token('plain'))->getStatusCode());
        self::assertSame(4, (int) $conn->fetchOne('SELECT COUNT(*) FROM rate_limit_log'));

        $platform = $this->token('ops', ['platform.manage']);
        $page = $this->api('GET', '/events/admin/security-log?perPage=3', $platform);
        self::assertSame(200, $page->getStatusCode(), (string) $page->getContent());
        self::assertCount(3, $this->json($page)['items']);
        self::assertSame(['deleted' => 4], $this->json($this->api('DELETE', '/events/admin/security-log/clear', $platform)));
    }
}
