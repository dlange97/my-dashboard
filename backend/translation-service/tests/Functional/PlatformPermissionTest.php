<?php

declare(strict_types=1);

namespace App\Tests\Functional;

use Lexik\Bundle\JWTAuthenticationBundle\Encoder\JWTEncoderInterface;
use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Bundle\FrameworkBundle\Test\WebTestCase;
use Symfony\Component\Console\Input\ArrayInput;
use Symfony\Component\Console\Output\BufferedOutput;
use Symfony\Component\HttpFoundation\Response;

/**
 * SEC-02: the translation catalogue is global (served to every tenant, also before login).
 * Reading the admin list stays with ROLE_ADMIN; writing needs `platform.manage`.
 */
final class PlatformPermissionTest extends WebTestCase
{
    private const INSTANCE = '11111111-1111-4111-8111-111111111111';
    private const KEY = 'common.secTestPlatformKey';

    public function testWritesNeedThePlatformPermission(): void
    {
        $client = static::createClient();
        self::assertSame('test', static::$kernel->getEnvironment());
        $application = new Application(static::$kernel);
        $application->setAutoExit(false);
        $out = new BufferedOutput();
        self::assertSame(0, $application->run(new ArrayInput(['command' => 'doctrine:migrations:migrate', '--no-interaction' => true]), $out), $out->fetch());

        $admin = $this->token(['ROLE_ADMIN'], []);
        $platform = $this->token(['ROLE_ADMIN'], ['platform.manage']);
        $operatorOnly = $this->token(['ROLE_USER'], ['platform.manage']);
        $user = $this->token(['ROLE_USER'], []);
        $body = ['translationKey' => self::KEY, 'values' => ['en' => 'Phishing', 'pl' => 'Phishing']];

        // unauthenticated
        $client->request('POST', '/translation/admin/translations', server: ['CONTENT_TYPE' => 'application/json'], content: json_encode($body));
        self::assertSame(401, $client->getResponse()->getStatusCode());

        foreach ([$admin, $user] as $token) {
            self::assertSame(403, $this->call($token, 'POST', '/translation/admin/translations', $body)->getStatusCode());
            self::assertSame(403, $this->call($token, 'PUT', '/translation/admin/translations/' . self::KEY, ['values' => ['en' => 'x']])->getStatusCode());
            self::assertSame(403, $this->call($token, 'DELETE', '/translation/admin/translations/' . self::KEY)->getStatusCode());
        }
        // The administrator of an instance can still read the admin list; a plain user cannot.
        self::assertSame(200, $this->call($admin, 'GET', '/translation/admin/translations')->getStatusCode());
        self::assertSame(403, $this->call($user, 'GET', '/translation/admin/translations')->getStatusCode());
        self::assertSame(200, $this->call($operatorOnly, 'GET', '/translation/admin/translations')->getStatusCode(), 'the platform operator may read what it writes');

        $this->call($platform, 'DELETE', '/translation/admin/translations/' . self::KEY); // leftover of an earlier run
        $created = $this->call($platform, 'POST', '/translation/admin/translations', $body);
        self::assertSame(201, $created->getStatusCode(), (string) $created->getContent());
        self::assertSame(200, $this->call($platform, 'PUT', '/translation/admin/translations/' . self::KEY, ['values' => ['en' => 'Changed']])->getStatusCode());
        self::assertSame(204, $this->call($platform, 'DELETE', '/translation/admin/translations/' . self::KEY)->getStatusCode());
    }

    public function testSecurityLogNeedsThePlatformPermission(): void
    {
        static::createClient();
        $admin = $this->token(['ROLE_ADMIN'], []);
        $platform = $this->token(['ROLE_USER'], ['platform.manage']);

        self::assertSame(403, $this->call($admin, 'GET', '/translation/admin/security-log')->getStatusCode());
        self::assertSame(403, $this->call($admin, 'DELETE', '/translation/admin/security-log/clear')->getStatusCode());
        $page = $this->call($platform, 'GET', '/translation/admin/security-log?perPage=3');
        self::assertSame(200, $page->getStatusCode(), (string) $page->getContent());
    }

    /**
     * @param list<string> $roles
     * @param list<string> $permissions
     */
    private function token(array $roles, array $permissions): string
    {
        /** @var JWTEncoderInterface $encoder */
        $encoder = static::getContainer()->get(JWTEncoderInterface::class);

        return $encoder->encode([
            'email' => 'u@example.com', 'id' => 'u', 'roles' => $roles, 'permissions' => $permissions,
            'instances' => [self::INSTANCE], 'instanceId' => self::INSTANCE,
        ]);
    }

    /** @param array<string, mixed>|null $body */
    private function call(string $token, string $method, string $uri, ?array $body = null): Response
    {
        $client = static::getClient();
        $client->request($method, $uri, server: [
            'HTTP_AUTHORIZATION' => 'Bearer ' . $token,
            'HTTP_X_INSTANCE_ID' => self::INSTANCE,
            'CONTENT_TYPE' => 'application/json',
        ], content: $body === null ? null : json_encode($body, JSON_THROW_ON_ERROR));

        return $client->getResponse();
    }
}
