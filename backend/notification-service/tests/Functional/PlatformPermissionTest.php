<?php

declare(strict_types=1);

namespace App\Tests\Functional;

/** SEC-02 / SEC-11: templates are global, so writing them (and the security log) needs `platform.manage`. */
final class PlatformPermissionTest extends NotificationWebTestCase
{
    /** @return iterable<string, array{string, string}> */
    public static function templateWrites(): iterable
    {
        yield 'legacy request-access' => ['PUT', '/notification/settings/template/request-access'];
        yield 'template by key' => ['PUT', '/notification/settings/templates/request-access'];
    }

    #[\PHPUnit\Framework\Attributes\DataProvider('templateWrites')]
    public function testTemplateWritesNeedThePlatformPermission(string $method, string $uri): void
    {
        $body = ['emailTitle' => 'Hacked', 'emailBody' => 'Click http://evil.example'];

        $this->client->request($method, $uri, server: ['CONTENT_TYPE' => 'application/json'], content: json_encode($body));
        self::assertSame(401, $this->client->getResponse()->getStatusCode());

        $tenantAdmin = $this->token('admin', ['dashboard.view', 'settings.view', 'settings.manage']);
        $viewer = $this->token('viewer', ['dashboard.view', 'settings.view']);
        $nobody = $this->token('nobody', ['dashboard.view']);
        $otherInstance = $this->token('other', ['dashboard.view', 'settings.view', 'settings.manage'], [self::INSTANCE_B]);

        foreach ([$tenantAdmin, $viewer, $nobody] as $token) {
            self::assertSame(403, $this->api($method, $uri, $token, $body)->getStatusCode(), $method . ' ' . $uri);
        }
        self::assertSame(403, $this->api($method, $uri, $otherInstance, $body, self::INSTANCE_B)->getStatusCode());

        $platform = $this->token('ops', ['dashboard.view', 'platform.manage']);
        // Passes authorization (the route itself may answer 200/404/405 depending on the method).
        self::assertNotSame(403, $this->api($method, $uri, $platform, $body)->getStatusCode());
    }

    public function testTemplateReadsStayUnderSettingsView(): void
    {
        $viewer = $this->token('viewer', ['dashboard.view', 'settings.view']);
        $platformOnly = $this->token('ops', ['platform.manage']);

        self::assertSame(200, $this->api('GET', '/notification/settings/templates', $viewer)->getStatusCode());
        self::assertSame(403, $this->api('GET', '/notification/settings/templates', $platformOnly)->getStatusCode());
        self::assertSame(403, $this->api('GET', '/notification/settings/templates', $this->token('x', ['dashboard.view']))->getStatusCode());
    }

    public function testSecurityLogNeedsThePlatformPermission(): void
    {
        $conn = $this->em()->getConnection();
        $conn->executeStatement('DELETE FROM rate_limit_log');
        for ($i = 1; $i <= 4; $i++) {
            $conn->insert('rate_limit_log', ['ip' => '10.0.0.' . $i, 'path' => '/notification/x', 'method' => 'GET', 'instance_id' => null, 'is_sensitive' => 0, 'user_agent' => 'phpunit', 'created_at' => '2026-12-16 10:0' . $i . ':00']);
        }
        $admin = $this->token('admin', ['dashboard.view', 'settings.view', 'settings.manage']);
        $platform = $this->token('ops', ['platform.manage']);

        self::assertSame(403, $this->api('GET', '/notification/admin/security-log', $admin)->getStatusCode());
        self::assertSame(403, $this->api('DELETE', '/notification/admin/security-log/clear', $admin)->getStatusCode());
        self::assertSame(4, (int) $conn->fetchOne('SELECT COUNT(*) FROM rate_limit_log'));

        $page = $this->api('GET', '/notification/admin/security-log?perPage=3', $platform);
        self::assertSame(200, $page->getStatusCode(), (string) $page->getContent());
        self::assertCount(3, $this->json($page)['items']);
        self::assertSame(200, $this->api('DELETE', '/notification/admin/security-log/clear', $platform)->getStatusCode());
    }
}
