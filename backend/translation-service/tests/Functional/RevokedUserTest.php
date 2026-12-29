<?php

declare(strict_types=1);

namespace App\Tests\Functional;

use Lexik\Bundle\JWTAuthenticationBundle\Encoder\JWTEncoderInterface;
use MyDashboard\Shared\Message\UserDeactivated;
use MyDashboard\Shared\Security\Revocation\UserDeactivatedHandler;
use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Bundle\FrameworkBundle\Test\WebTestCase;
use Symfony\Component\Console\Input\ArrayInput;
use Symfony\Component\Console\Output\BufferedOutput;
use Symfony\Component\HttpFoundation\Response;

/**
 * K33 / SR-L19 (L2-03): a deactivated platform operator loses the translation admin API (writes and the security log)
 * as soon as UserDeactivated is consumed, not when the access JWT expires. Other users keep working.
 */
final class RevokedUserTest extends WebTestCase
{
    private const INSTANCE = '11111111-1111-4111-8111-111111111111';
    private const KEY = 'common.secTestRevokedKey';

    public function testOldTokenOfADeactivatedOperatorIsRefusedEverywhere(): void
    {
        $client = static::createClient();
        $this->migrate();
        $userId = 'revoked-' . bin2hex(random_bytes(6));
        $token = $this->token($userId);
        $other = $this->token('other-' . bin2hex(random_bytes(6)));
        $body = ['translationKey' => self::KEY, 'values' => ['en' => 'Before', 'pl' => 'Przed']];

        $this->call($other, 'DELETE', '/translation/admin/translations/' . self::KEY); // leftover of an earlier run
        self::assertSame(201, $this->call($token, 'POST', '/translation/admin/translations', $body)->getStatusCode());
        self::assertSame(200, $this->call($token, 'GET', '/translation/admin/security-log?perPage=1')->getStatusCode());

        $handler = static::getContainer()->get(UserDeactivatedHandler::class);
        self::assertInstanceOf(UserDeactivatedHandler::class, $handler);
        $handler(new UserDeactivated($userId, time()));

        $requests = [
            ['POST', '/translation/admin/translations', ['translationKey' => self::KEY . 'X', 'values' => ['en' => 'Phishing']]],
            ['PUT', '/translation/admin/translations/' . self::KEY, ['values' => ['en' => 'Phishing']]],
            ['DELETE', '/translation/admin/translations/' . self::KEY, null],
            ['GET', '/translation/admin/security-log?perPage=1', null],
            ['GET', '/translation/admin/translations', null],
        ];
        foreach ($requests as [$method, $uri, $payload]) {
            $refused = $this->call($token, $method, $uri, $payload);
            self::assertSame(401, $refused->getStatusCode(), $method . ' ' . $uri);
            self::assertStringContainsString('application/problem+json', (string) $refused->headers->get('Content-Type'));
        }

        // The key is untouched and another operator still works.
        $list = $this->call($other, 'GET', '/translation/admin/translations');
        self::assertSame(200, $list->getStatusCode());
        self::assertStringContainsString('Before', (string) $list->getContent());
        self::assertStringNotContainsString('Phishing', (string) $list->getContent());
        self::assertSame(204, $this->call($other, 'DELETE', '/translation/admin/translations/' . self::KEY)->getStatusCode());
        self::assertSame(1, (int) $client->getContainer()->get('doctrine.dbal.default_connection')
            ->fetchOne('SELECT COUNT(*) FROM revoked_user WHERE user_id = ?', [$userId]));
    }

    public function testTokenIssuedAfterTheDeactivationIsAccepted(): void
    {
        static::createClient();
        $this->migrate();
        $userId = 'reactivated-' . bin2hex(random_bytes(6));
        $handler = static::getContainer()->get(UserDeactivatedHandler::class);
        self::assertInstanceOf(UserDeactivatedHandler::class, $handler);
        $handler(new UserDeactivated($userId, time() - 30));

        self::assertSame(200, $this->call($this->token($userId), 'GET', '/translation/admin/security-log?perPage=1')->getStatusCode());
    }

    private function migrate(): void
    {
        $application = new Application(static::$kernel);
        $application->setAutoExit(false);
        $out = new BufferedOutput();
        self::assertSame(0, $application->run(new ArrayInput(['command' => 'doctrine:migrations:migrate', '--no-interaction' => true]), $out), $out->fetch());
    }

    private function token(string $userId): string
    {
        /** @var JWTEncoderInterface $encoder */
        $encoder = static::getContainer()->get(JWTEncoderInterface::class);

        return $encoder->encode([
            'email' => $userId . '@example.com', 'id' => $userId, 'roles' => ['ROLE_ADMIN'], 'permissions' => ['platform.manage'],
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
