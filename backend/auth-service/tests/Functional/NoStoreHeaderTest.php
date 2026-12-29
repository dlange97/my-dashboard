<?php

declare(strict_types=1);

namespace App\Tests\Functional;

/** C24: API responses with user data are never stored in an HTTP cache (also errors). */
final class NoStoreHeaderTest extends AuthWebTestCase
{
    public function testUserDataAndErrorsAreNoStore(): void
    {
        $this->createUser('web@example.com', [$this->createInstance('acme')]);
        $this->login('web@example.com');

        $this->client->request('GET', '/auth/me');
        $me = $this->client->getResponse();
        self::assertSame(200, $me->getStatusCode());
        self::assertStringContainsString('no-store', (string) $me->headers->get('Cache-Control'));
        self::assertSame('no-cache', $me->headers->get('Pragma'));

        $this->client->getCookieJar()->clear();
        $this->client->request('GET', '/auth/me');
        $anonymous = $this->client->getResponse();
        self::assertSame(401, $anonymous->getStatusCode());
        self::assertStringContainsString('no-store', (string) $anonymous->headers->get('Cache-Control'));

        $refresh = $this->postJson('/auth/token/refresh');
        self::assertSame(401, $refresh->getStatusCode());
        self::assertStringContainsString('no-store', (string) $refresh->headers->get('Cache-Control'));

        $this->client->request('GET', '/auth/health');
        self::assertStringContainsString('no-store', (string) $this->client->getResponse()->headers->get('Cache-Control'));
    }
}
