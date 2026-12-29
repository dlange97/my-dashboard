<?php

declare(strict_types=1);

namespace App\Tests\Functional;

use App\Security\Session\MixedTransportAuditor;
use Monolog\Handler\TestHandler;

/**
 * W10-02: a token-client request carrying the web session cookies (practically only XSS in the web origin) is
 * refused as before (401 `refresh_missing`, logout ends nothing) and leaves a trace in the security log.
 */
final class MixedTransportAuditTest extends AuthWebTestCase
{
    public function testRefreshWithMobileHeaderAndWebCookieIsLogged(): void
    {
        $this->createUser('web@example.com', [$this->createInstance('acme')]);
        $refresh = (string) $this->cookie($this->login('web@example.com'), 'refresh_token', '/auth/token')?->getValue();

        $response = $this->postJson('/auth/token/refresh', null, ['HTTP_X_CLIENT_TYPE' => 'mobile']);

        self::assertSame(401, $response->getStatusCode());
        self::assertSame('refresh_missing', $this->json($response)['code']);
        $records = $this->mixedTransportRecords();
        self::assertCount(1, $records);
        self::assertSame('refresh', $records[0]['endpoint']);
        self::assertSame(['refresh_token', 'jwt_token'], $records[0]['cookies']);
        self::assertStringNotContainsString($refresh, json_encode($records, JSON_THROW_ON_ERROR), 'no cookie values in the log');
    }

    public function testLogoutWithMobileHeaderAndWebCookieIsLogged(): void
    {
        $this->createUser('web@example.com', [$this->createInstance('acme')]);
        $this->login('web@example.com');

        self::assertSame(204, $this->postJson('/auth/logout', null, ['HTTP_X_CLIENT_TYPE' => 'mobile'])->getStatusCode());

        $records = $this->mixedTransportRecords();
        self::assertCount(1, $records);
        self::assertSame('logout', $records[0]['endpoint']);
    }

    public function testRegularClientsAreNotLogged(): void
    {
        $this->createUser('web@example.com', [$this->createInstance('acme')]);
        $this->login('web@example.com');
        self::assertSame(200, $this->postJson('/auth/token/refresh')->getStatusCode());
        self::assertSame([], $this->mixedTransportRecords());

        $this->client->getCookieJar()->clear();
        $tokens = $this->json($this->login('web@example.com', mobile: true));
        $mobile = $this->postJson('/auth/token/refresh', ['refresh_token' => $tokens['refresh_token']], ['HTTP_X_CLIENT_TYPE' => 'mobile']);
        self::assertSame(200, $mobile->getStatusCode());
        self::assertSame([], $this->mixedTransportRecords());
    }

    /** @return list<array<string, mixed>> contexts of the records of the last request */
    private function mixedTransportRecords(): array
    {
        $handler = static::getContainer()->get('monolog.handler.security_test');
        self::assertInstanceOf(TestHandler::class, $handler);

        $records = [];
        foreach ($handler->getRecords() as $record) {
            if ($record->message === MixedTransportAuditor::EVENT) {
                $records[] = $record->context;
            }
        }

        return $records;
    }
}
