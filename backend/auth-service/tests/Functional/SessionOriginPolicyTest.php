<?php

declare(strict_types=1);

namespace App\Tests\Functional;

use Symfony\Component\BrowserKit\Cookie as BrowserCookie;

/**
 * C-SEC-01: the destructive side effects of a web logout or a refused web refresh (clearing cookies,
 * `Clear-Site-Data`) apply only to a same-origin request (`Sec-Fetch-Site: same-origin`, or an `Origin` on the
 * CORS allowlist) that carries a session cookie. A cross-site form POST (CSRF) gets a bare 204/401 and changes
 * nothing: it can neither sign the user out nor wipe the offline queue of the PWA.
 */
final class SessionOriginPolicyTest extends AuthWebTestCase
{
    private const CROSS_SITE = [
        'HTTP_SEC_FETCH_SITE' => 'cross-site',
        'HTTP_ORIGIN'         => 'https://evil.example',
    ];

    public function testCrossSiteLogoutWithoutCookieGetsNoSideEffects(): void
    {
        $this->createUser('web@example.com', [$this->createInstance('acme')]);
        $this->login('web@example.com');
        $this->client->getCookieJar()->clear();

        $logout = $this->postJson('/auth/logout', null, self::CROSS_SITE);

        self::assertSame(204, $logout->getStatusCode());
        self::assertSame([], $logout->headers->getCookies(), 'no clearing Set-Cookie');
        self::assertFalse($logout->headers->has('Clear-Site-Data'));
        self::assertSame('0', $this->revokedCount());
    }

    public function testCrossSiteLogoutWithCookieDoesNotWipeTheBrowser(): void
    {
        $this->createUser('web@example.com', [$this->createInstance('acme')]);
        $this->login('web@example.com');

        // A browser never sends the SameSite=Strict refresh cookie cross-site; even if it did, no wipe.
        $logout = $this->postJson('/auth/logout', null, self::CROSS_SITE);

        self::assertSame(204, $logout->getStatusCode());
        self::assertSame([], $logout->headers->getCookies());
        self::assertFalse($logout->headers->has('Clear-Site-Data'));
    }

    public function testLogoutWithoutAnyOriginSignalGetsNoSideEffects(): void
    {
        $this->createUser('web@example.com', [$this->createInstance('acme')]);
        $this->login('web@example.com');

        $logout = $this->postJson('/auth/logout');

        self::assertSame(204, $logout->getStatusCode());
        self::assertSame([], $logout->headers->getCookies());
        self::assertFalse($logout->headers->has('Clear-Site-Data'));
        self::assertSame('1', $this->revokedCount(), 'the presented refresh token is still revoked');
    }

    public function testSameOriginLogoutWithoutCookieGetsNoSideEffects(): void
    {
        $logout = $this->postJson('/auth/logout', null, self::SAME_ORIGIN);

        self::assertSame(204, $logout->getStatusCode());
        self::assertSame([], $logout->headers->getCookies());
        self::assertFalse($logout->headers->has('Clear-Site-Data'));
    }

    public function testSameOriginLogoutWithCookieClearsTheBrowser(): void
    {
        $this->createUser('web@example.com', [$this->createInstance('acme')]);
        $this->login('web@example.com');

        $logout = $this->postJson('/auth/logout', null, self::SAME_ORIGIN);

        self::assertSame('"cache", "storage"', $logout->headers->get('Clear-Site-Data'));
        self::assertTrue($this->cookie($logout, 'refresh_token', '/auth/logout')?->isCleared() ?? false);
    }

    public function testAllowlistedOriginWithoutFetchMetadataCountsAsSameOrigin(): void
    {
        $this->createUser('web@example.com', [$this->createInstance('acme')]);
        $this->login('web@example.com');

        $logout = $this->postJson('/auth/logout', null, ['HTTP_ORIGIN' => 'http://localhost:5173']);

        self::assertSame('"cache", "storage"', $logout->headers->get('Clear-Site-Data'));
    }

    public function testOriginOutsideTheAllowlistIsNotSameOrigin(): void
    {
        $this->createUser('web@example.com', [$this->createInstance('acme')]);
        $this->login('web@example.com');

        foreach (['https://localhost.evil.example', 'null', 'http://localhost:5173.evil.example'] as $origin) {
            $logout = $this->postJson('/auth/logout', null, ['HTTP_ORIGIN' => $origin]);
            self::assertFalse($logout->headers->has('Clear-Site-Data'), $origin);
            self::assertSame([], $logout->headers->getCookies(), $origin);
        }
    }

    public function testCrossSiteRefreshRejectionDoesNotWipeOrClear(): void
    {
        $this->createUser('web@example.com', [$this->createInstance('acme')]);
        $first = (string) $this->cookie($this->login('web@example.com'), 'refresh_token', '/auth/token')?->getValue();
        self::assertSame(200, $this->postJson('/auth/token/refresh', null, self::SAME_ORIGIN)->getStatusCode());

        $this->client->getCookieJar()->clear();
        $this->client->getCookieJar()->set(new BrowserCookie('refresh_token', $first, null, '/auth/token'));
        $reused = $this->postJson('/auth/token/refresh', null, self::CROSS_SITE);

        self::assertSame(401, $reused->getStatusCode());
        self::assertSame('refresh_reused', $this->json($reused)['code']);
        self::assertFalse($reused->headers->has('Clear-Site-Data'));
        self::assertSame([], $reused->headers->getCookies());
    }

    public function testCrossSiteRefreshWithoutCookieClearsNothing(): void
    {
        $missing = $this->postJson('/auth/token/refresh', null, self::CROSS_SITE);

        self::assertSame('refresh_missing', $this->json($missing)['code']);
        self::assertSame([], $missing->headers->getCookies());
        self::assertFalse($missing->headers->has('Clear-Site-Data'));
    }

    public function testSameOriginRefreshRejectionWipesStorage(): void
    {
        $this->createUser('web@example.com', [$this->createInstance('acme')]);
        $first = (string) $this->cookie($this->login('web@example.com'), 'refresh_token', '/auth/token')?->getValue();
        self::assertSame(200, $this->postJson('/auth/token/refresh', null, self::SAME_ORIGIN)->getStatusCode());

        $this->client->getCookieJar()->clear();
        $this->client->getCookieJar()->set(new BrowserCookie('refresh_token', $first, null, '/auth/token'));
        $reused = $this->postJson('/auth/token/refresh', null, self::SAME_ORIGIN);

        self::assertSame('"storage"', $reused->headers->get('Clear-Site-Data'));
        self::assertTrue($this->cookie($reused, 'refresh_token', '/auth/token')?->isCleared() ?? false);
    }

    private function revokedCount(): string
    {
        return (string) $this->em()->getConnection()->fetchOne('SELECT COUNT(*) FROM refresh_token WHERE revoked_at IS NOT NULL');
    }
}
