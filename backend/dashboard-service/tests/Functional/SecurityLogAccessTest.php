<?php

declare(strict_types=1);

namespace App\Tests\Functional;

/** SEC-11: the security log is global, so reading and clearing it needs `platform.manage`. */
final class SecurityLogAccessTest extends DashboardWebTestCase
{
    public function testOnlyThePlatformPermissionOpensTheLog(): void
    {
        $conn = $this->em()->getConnection();
        $conn->executeStatement('DELETE FROM rate_limit_log');
        foreach ([1, 2, 3, 4] as $i) {
            $conn->insert('rate_limit_log', ['ip' => '10.0.0.' . $i, 'path' => '/dashboard/x', 'method' => 'GET', 'instance_id' => null, 'is_sensitive' => 0, 'user_agent' => 'phpunit', 'created_at' => '2026-12-16 10:0' . $i . ':00']);
        }

        $none = $this->token('plain');
        $admin = $this->token('adm', [...self::ALL_PERMISSIONS, 'settings.view', 'settings.manage', 'users.assign_roles']);
        $platform = $this->token('ops', ['platform.manage']);

        $this->client->request('GET', '/dashboard/admin/security-log');
        self::assertSame(401, $this->client->getResponse()->getStatusCode());

        foreach ([$none, $admin] as $token) {
            self::assertSame(403, $this->api('GET', '/dashboard/admin/security-log', $token)->getStatusCode());
            self::assertSame(403, $this->api('DELETE', '/dashboard/admin/security-log/clear', $token)->getStatusCode());
        }
        self::assertSame(4, (int) $conn->fetchOne('SELECT COUNT(*) FROM rate_limit_log'));

        $page = $this->api('GET', '/dashboard/admin/security-log?perPage=3', $platform);
        self::assertSame(200, $page->getStatusCode(), (string) $page->getContent());
        self::assertCount(3, $this->json($page)['items']);

        $cleared = $this->api('DELETE', '/dashboard/admin/security-log/clear', $platform);
        self::assertSame(200, $cleared->getStatusCode());
        self::assertSame(['deleted' => 4], $this->json($cleared));
    }
}
