<?php

declare(strict_types=1);

namespace App\Tests\Functional;

use App\Entity\User;
use Lexik\Bundle\JWTAuthenticationBundle\Encoder\JWTEncoderInterface;
use Symfony\Component\HttpFoundation\Cookie;

/**
 * Contract K1: login, refresh with rotation and reuse detection, logout (web and mobile).
 */
final class SessionFlowTest extends AuthWebTestCase
{
    public function testWebLoginSetsCookiesAndReturnsOnlyUser(): void
    {
        $instance = $this->createInstance('acme');
        $this->createUser('web@example.com', [$instance]);

        $response = $this->login('web@example.com');

        self::assertSame(200, $response->getStatusCode());
        $body = $this->json($response);
        self::assertSame(['user', 'refreshExpiresAt'], array_keys($body));
        self::assertSame('web@example.com', $body['user']['email']);
        self::assertSame($instance->getId(), $body['user']['instanceId']);
        self::assertSame([$instance->getId()], $body['user']['instances']);
        self::assertStringContainsString('no-store', (string) $response->headers->get('Cache-Control'));

        $access = $this->cookie($response, 'jwt_token', '/');
        self::assertNotNull($access);
        self::assertTrue($access->isHttpOnly());
        self::assertSame(Cookie::SAMESITE_LAX, $access->getSameSite());

        foreach (['/auth/token', '/auth/logout'] as $path) {
            $refresh = $this->cookie($response, 'refresh_token', $path);
            self::assertNotNull($refresh, 'refresh_token cookie for ' . $path);
            self::assertTrue($refresh->isHttpOnly());
            self::assertSame(Cookie::SAMESITE_STRICT, $refresh->getSameSite());
            self::assertFalse($refresh->isSecure(), 'Secure is off in the test environment only');
            self::assertSame(64, strlen((string) $refresh->getValue()));
        }
    }

    public function testMobileLoginReturnsTokensInBodyAndNoCookies(): void
    {
        $instance = $this->createInstance('acme');
        $this->createUser('mobile@example.com', [$instance]);

        $response = $this->login('mobile@example.com', mobile: true);

        self::assertSame(200, $response->getStatusCode());
        $body = $this->json($response);
        self::assertEqualsCanonicalizing(['token', 'refresh_token', 'user', 'refreshExpiresAt'], array_keys($body));
        self::assertSame([], $response->headers->getCookies());

        /** @var JWTEncoderInterface $encoder */
        $encoder = static::getContainer()->get(JWTEncoderInterface::class);
        $claims  = $encoder->decode($body['token']);
        self::assertSame([$instance->getId()], $claims['instances']);
        self::assertSame($instance->getId(), $claims['instanceId']);
        self::assertContains('notes.view', $claims['permissions']);
        $expectedTtl = (int) ($_SERVER['JWT_TOKEN_TTL'] ?? $_ENV['JWT_TOKEN_TTL'] ?? getenv('JWT_TOKEN_TTL') ?: 900);
        self::assertSame($expectedTtl, $claims['exp'] - $claims['iat'], 'access TTL = JWT_TOKEN_TTL');
        self::assertSame(2592000, $claims['sessionTtlSeconds'], 'session TTL defaults to 30 days');
    }

    public function testMultiInstanceUserGetsAllInstancesAndNoSingleInstanceId(): void
    {
        $a = $this->createInstance('alpha');
        $b = $this->createInstance('beta');
        $this->createUser('multi@example.com', [$a, $b]);

        $body = $this->json($this->login('multi@example.com', mobile: true));

        self::assertNull($body['user']['instanceId']);
        self::assertEqualsCanonicalizing([$a->getId(), $b->getId()], $body['user']['instances']);
    }

    public function testInvalidCredentialsReturn401(): void
    {
        $this->createUser('web@example.com');

        $response = $this->postJson('/auth/login', ['email' => 'web@example.com', 'password' => 'wrong']);

        self::assertSame(401, $response->getStatusCode());
        self::assertNull($this->cookie($response, 'refresh_token', '/auth/token'));
    }

    public function testWebRefreshRotatesTokenAndReuseRevokesFamily(): void
    {
        $this->createUser('web@example.com', [$this->createInstance('acme')]);
        $login    = $this->login('web@example.com');
        $original = (string) $this->cookie($login, 'refresh_token', '/auth/token')?->getValue();

        // Web: no body, the cookie (Path=/auth/token) is sent by the browser.
        $refresh = $this->postJson('/auth/token/refresh');
        self::assertSame(200, $refresh->getStatusCode(), (string) $refresh->getContent());
        self::assertSame(['user', 'refreshExpiresAt'], array_keys($this->json($refresh)));
        $rotated = (string) $this->cookie($refresh, 'refresh_token', '/auth/token')?->getValue();
        self::assertNotSame('', $rotated);
        self::assertNotSame($original, $rotated);
        self::assertNotNull($this->cookie($refresh, 'jwt_token', '/'));

        // The new access cookie works.
        $this->client->request('GET', '/auth/me');
        self::assertSame(200, $this->client->getResponse()->getStatusCode());

        // Replaying the rotated (old) token: 401 and the whole family is revoked.
        $this->client->getCookieJar()->clear();
        $this->client->getCookieJar()->set(new \Symfony\Component\BrowserKit\Cookie('refresh_token', $original, null, '/auth/token'));
        $reuse = $this->postJson('/auth/token/refresh', null, self::SAME_ORIGIN);
        self::assertSame(401, $reuse->getStatusCode());
        self::assertSame('application/problem+json', $reuse->headers->get('Content-Type'));
        self::assertSame(401, $this->json($reuse)['status']);
        $cleared = $this->cookie($reuse, 'refresh_token', '/auth/token');
        self::assertNotNull($cleared);
        self::assertTrue($cleared->isCleared());

        $this->client->getCookieJar()->set(new \Symfony\Component\BrowserKit\Cookie('refresh_token', $rotated, null, '/auth/token'));
        self::assertSame(401, $this->postJson('/auth/token/refresh')->getStatusCode(), 'family revoked after reuse');
    }

    public function testMobileRefreshRotatesTokenAndReuseRevokesFamily(): void
    {
        $this->createUser('mobile@example.com', [$this->createInstance('acme')]);
        $mobile = ['HTTP_X_CLIENT_TYPE' => 'mobile'];
        $first  = $this->json($this->login('mobile@example.com', mobile: true));

        $refresh = $this->postJson('/auth/token/refresh', ['refresh_token' => $first['refresh_token']], $mobile);
        self::assertSame(200, $refresh->getStatusCode());
        $second = $this->json($refresh);
        self::assertEqualsCanonicalizing(['token', 'refresh_token', 'user', 'refreshExpiresAt'], array_keys($second));
        self::assertNotSame($first['refresh_token'], $second['refresh_token']);
        self::assertSame([], $refresh->headers->getCookies());

        $reuse = $this->postJson('/auth/token/refresh', ['refresh_token' => $first['refresh_token']], $mobile);
        self::assertSame(401, $reuse->getStatusCode());

        $afterReuse = $this->postJson('/auth/token/refresh', ['refresh_token' => $second['refresh_token']], $mobile);
        self::assertSame(401, $afterReuse->getStatusCode(), 'family revoked after reuse');
    }

    public function testRefreshValidationErrors(): void
    {
        $mobile = ['HTTP_X_CLIENT_TYPE' => 'mobile'];

        // SR-C27: a missing token is 401 `refresh_missing` for both transports (was 400 for mobile).
        $missing = $this->postJson('/auth/token/refresh', [], $mobile);
        self::assertSame(401, $missing->getStatusCode());
        self::assertSame('refresh_missing', $this->json($missing)['code']);
        self::assertSame([], $missing->headers->getCookies(), 'a token client never gets Set-Cookie');

        $this->client->request('POST', '/auth/token/refresh', server: ['CONTENT_TYPE' => 'application/json'] + $mobile, content: '{bad');
        self::assertSame(400, $this->client->getResponse()->getStatusCode());

        $noCookie = $this->postJson('/auth/token/refresh');
        self::assertSame(401, $noCookie->getStatusCode());
        self::assertSame('refresh_missing', $this->json($noCookie)['code']);

        $unknown = $this->postJson('/auth/token/refresh', ['refresh_token' => str_repeat('a', 64)], $mobile);
        self::assertSame(401, $unknown->getStatusCode());
        self::assertSame('Invalid or expired refresh token.', $this->json($unknown)['error']);
        self::assertSame('refresh_invalid', $this->json($unknown)['code']);
    }

    /**
     * SR-C27 / T-33 (reproduction of F-2): a script in the web origin adds `X-Client-Type: mobile` to a refresh
     * request; the browser sends the httpOnly refresh cookie. Before W10 the response carried both tokens in the
     * body. Now the cookie is ignored for a token client: 401 `refresh_missing`, no tokens, the session untouched.
     */
    public function testWebSessionCannotBeUpgradedToBodyTokensWithTheClientTypeHeader(): void
    {
        $this->createUser('web@example.com', [$this->createInstance('acme')]);
        $this->login('web@example.com');

        $upgrade = $this->postJson('/auth/token/refresh', null, ['HTTP_X_CLIENT_TYPE' => 'mobile']);

        self::assertSame(401, $upgrade->getStatusCode(), (string) $upgrade->getContent());
        $body = $this->json($upgrade);
        self::assertSame('refresh_missing', $body['code']);
        self::assertArrayNotHasKey('token', $body);
        self::assertArrayNotHasKey('refresh_token', $body);
        self::assertSame([], $upgrade->headers->getCookies());
        self::assertSame('0', (string) $this->em()->getConnection()->fetchOne('SELECT COUNT(*) FROM refresh_token WHERE used_at IS NOT NULL OR revoked_at IS NOT NULL'));

        // The web session itself still works (the token was neither used nor revoked).
        $web = $this->postJson('/auth/token/refresh');
        self::assertSame(200, $web->getStatusCode(), (string) $web->getContent());
        self::assertSame(['user', 'refreshExpiresAt'], array_keys($this->json($web)));
    }

    /** SR-C27: the web client reads the refresh token only from the cookie; a token in the body is ignored. */
    public function testWebRefreshIgnoresATokenInTheBody(): void
    {
        $this->createUser('web@example.com', [$this->createInstance('acme')]);
        $login = $this->login('web@example.com');
        $token = (string) $this->cookie($login, 'refresh_token', '/auth/token')?->getValue();
        $this->client->getCookieJar()->clear();

        $response = $this->postJson('/auth/token/refresh', ['refresh_token' => $token]);

        self::assertSame(401, $response->getStatusCode());
        self::assertSame('refresh_missing', $this->json($response)['code']);
        self::assertSame('0', (string) $this->em()->getConnection()->fetchOne('SELECT COUNT(*) FROM refresh_token WHERE used_at IS NOT NULL'));
    }

    /** SR-C27c: a family remembers its client type; the other transport gets 401 without rotation or revocation. */
    public function testClientTypeMismatchIsRefusedAndKeepsTheFamily(): void
    {
        $this->createUser('mobile@example.com', [$this->createInstance('acme')]);
        $mobile = ['HTTP_X_CLIENT_TYPE' => 'mobile'];
        $tokens = $this->json($this->login('mobile@example.com', mobile: true));
        self::assertSame('mobile', (string) $this->em()->getConnection()->fetchOne('SELECT client_type FROM refresh_token'));

        // Mobile token presented as a web cookie.
        $this->client->getCookieJar()->set(new \Symfony\Component\BrowserKit\Cookie('refresh_token', $tokens['refresh_token'], null, '/auth/token'));
        $asWeb = $this->postJson('/auth/token/refresh');
        self::assertSame(401, $asWeb->getStatusCode());
        self::assertSame('client_type_mismatch', $this->json($asWeb)['code']);
        self::assertArrayNotHasKey('token', $this->json($asWeb));
        self::assertNull($this->cookie($asWeb, 'jwt_token', '/')?->getValue() ?: null, 'no new access cookie');
        $this->client->getCookieJar()->clear();

        // The mobile session is intact: no rotation, no revocation.
        $ok = $this->postJson('/auth/token/refresh', ['refresh_token' => $tokens['refresh_token']], $mobile);
        self::assertSame(200, $ok->getStatusCode(), (string) $ok->getContent());

        // Web token presented in the body by a token client.
        $this->createUser('web@example.com', [$this->createInstance('beta')]);
        $webToken = (string) $this->cookie($this->login('web@example.com'), 'refresh_token', '/auth/token')?->getValue();
        $this->client->getCookieJar()->clear();
        $asMobile = $this->postJson('/auth/token/refresh', ['refresh_token' => $webToken], $mobile);
        self::assertSame(401, $asMobile->getStatusCode());
        self::assertSame('client_type_mismatch', $this->json($asMobile)['code']);
        self::assertArrayNotHasKey('refresh_token', $this->json($asMobile));
        self::assertSame([], $asMobile->headers->getCookies());
    }

    /** Rolling deploy: a family issued before W10 (client_type NULL) is bound to the transport of its first refresh. */
    public function testLegacyFamilyIsBoundToTheTransportOfItsFirstRefresh(): void
    {
        $this->createUser('mobile@example.com', [$this->createInstance('acme')]);
        $mobile = ['HTTP_X_CLIENT_TYPE' => 'mobile'];
        $tokens = $this->json($this->login('mobile@example.com', mobile: true));
        $this->em()->getConnection()->executeStatement('UPDATE refresh_token SET client_type = NULL');

        $first = $this->postJson('/auth/token/refresh', ['refresh_token' => $tokens['refresh_token']], $mobile);
        self::assertSame(200, $first->getStatusCode(), (string) $first->getContent());
        $rotated = $this->json($first)['refresh_token'];

        $this->client->getCookieJar()->set(new \Symfony\Component\BrowserKit\Cookie('refresh_token', $rotated, null, '/auth/token'));
        $asWeb = $this->postJson('/auth/token/refresh');
        self::assertSame('client_type_mismatch', $this->json($asWeb)['code']);
    }

    /** SR-C27f: every reason of a refused refresh has its own stable `code`. */
    public function testEveryRefreshRejectionCarriesAStableCode(): void
    {
        $mobile  = ['HTTP_X_CLIENT_TYPE' => 'mobile'];
        $refresh = fn (string $token): string => (string) ($this->json($this->postJson('/auth/token/refresh', ['refresh_token' => $token], $mobile))['code'] ?? '');
        $conn    = $this->em()->getConnection();

        $this->createUser('a@example.com', [$this->createInstance('acme')]);

        // refresh_reused: the first token after rotation.
        $first  = $this->json($this->login('a@example.com', mobile: true))['refresh_token'];
        $second = $this->json($this->postJson('/auth/token/refresh', ['refresh_token' => $first], $mobile))['refresh_token'];
        self::assertSame('refresh_reused', $refresh($first));
        // refresh_revoked: the rest of the family after reuse detection.
        self::assertSame('refresh_revoked', $refresh($second));

        // refresh_revoked after logout.
        $loggedOut = $this->json($this->login('a@example.com', mobile: true))['refresh_token'];
        $this->postJson('/auth/logout', ['refresh_token' => $loggedOut], $mobile);
        self::assertSame('refresh_revoked', $refresh($loggedOut));

        // refresh_expired.
        $expired = $this->json($this->login('a@example.com', mobile: true))['refresh_token'];
        $conn->executeStatement('UPDATE refresh_token SET expires_at = ? WHERE token_hash = ?', ['2000-01-01 00:00:00', hash('sha256', $expired)]);
        self::assertSame('refresh_expired', $refresh($expired));

        // account_inactive.
        $inactive = $this->json($this->login('a@example.com', mobile: true))['refresh_token'];
        $conn->executeStatement('UPDATE `user` SET status = ?', [User::STATUS_INACTIVE]);
        self::assertSame('account_inactive', $refresh($inactive));

        self::assertSame('refresh_invalid', $refresh(str_repeat('b', 64)));
        self::assertSame('refresh_missing', (string) ($this->json($this->postJson('/auth/token/refresh', null, $mobile))['code'] ?? ''));
    }

    /**
     * SR-C36 for web: only a security decision (revoked, reused, inactive account) asks the browser to wipe storage;
     * an expired or missing cookie keeps the offline queue (P5), a token client never gets the header.
     */
    public function testWebRefreshRejectionWipesStorageOnlyForSecurityCodes(): void
    {
        $conn = $this->em()->getConnection();
        $this->createUser('w@example.com', [$this->createInstance('acme')]);
        $webRefresh = function (?string $token): \Symfony\Component\HttpFoundation\Response {
            $this->client->getCookieJar()->clear();
            if ($token !== null) {
                $this->client->getCookieJar()->set(new \Symfony\Component\BrowserKit\Cookie('refresh_token', $token, null, '/auth/token'));
            }

            return $this->postJson('/auth/token/refresh', null, self::SAME_ORIGIN);
        };
        $loginToken = fn (): string => (string) $this->cookie($this->login('w@example.com'), 'refresh_token', '/auth/token')?->getValue();

        $missing = $webRefresh(null);
        self::assertSame('refresh_missing', $this->json($missing)['code']);
        self::assertFalse($missing->headers->has('Clear-Site-Data'));

        $expired = $loginToken();
        $conn->executeStatement('UPDATE refresh_token SET expires_at = ? WHERE token_hash = ?', ['2000-01-01 00:00:00', hash('sha256', $expired)]);
        $response = $webRefresh($expired);
        self::assertSame('refresh_expired', $this->json($response)['code']);
        self::assertFalse($response->headers->has('Clear-Site-Data'));

        $first = $loginToken();
        self::assertSame(200, $webRefresh($first)->getStatusCode());
        $reused = $webRefresh($first);
        self::assertSame('refresh_reused', $this->json($reused)['code']);
        self::assertSame('"storage"', $reused->headers->get('Clear-Site-Data'));

        $inactive = $loginToken();
        $conn->executeStatement('UPDATE `user` SET status = ?', [User::STATUS_INACTIVE]);
        $response = $webRefresh($inactive);
        self::assertSame('account_inactive', $this->json($response)['code']);
        self::assertSame('"storage"', $response->headers->get('Clear-Site-Data'));

        $mobile = $this->postJson('/auth/token/refresh', ['refresh_token' => $first], ['HTTP_X_CLIENT_TYPE' => 'mobile']);
        self::assertSame(401, $mobile->getStatusCode());
        self::assertFalse($mobile->headers->has('Clear-Site-Data'), 'token clients never get it');
    }

    public function testExpiredRefreshTokenIsRejected(): void
    {
        $this->createUser('mobile@example.com', [$this->createInstance('acme')]);
        $tokens = $this->json($this->login('mobile@example.com', mobile: true));

        $this->em()->getConnection()->executeStatement('UPDATE refresh_token SET expires_at = ?', ['2000-01-01 00:00:00']);

        $response = $this->postJson('/auth/token/refresh', ['refresh_token' => $tokens['refresh_token']], ['HTTP_X_CLIENT_TYPE' => 'mobile']);
        self::assertSame(401, $response->getStatusCode());
    }

    public function testRefreshIsRejectedForDeactivatedUser(): void
    {
        $this->createUser('mobile@example.com', [$this->createInstance('acme')]);
        $tokens = $this->json($this->login('mobile@example.com', mobile: true));

        $this->em()->getConnection()->executeStatement('UPDATE `user` SET status = ?', [User::STATUS_INACTIVE]);

        $response = $this->postJson('/auth/token/refresh', ['refresh_token' => $tokens['refresh_token']], ['HTTP_X_CLIENT_TYPE' => 'mobile']);
        self::assertSame(401, $response->getStatusCode());
        self::assertSame(
            '1',
            (string) $this->em()->getConnection()->fetchOne('SELECT COUNT(*) FROM refresh_token WHERE revoked_at IS NOT NULL'),
        );
    }

    public function testRefreshUsesJwtSessionSettingTtl(): void
    {
        $this->em()->getConnection()->executeStatement(
            "INSERT INTO jwt_session_setting (name, ttl_seconds, created_at, updated_at) VALUES ('short', 3600, NOW(), NOW())",
        );
        $this->createUser('web@example.com', [$this->createInstance('acme')]);

        $refresh = $this->cookie($this->login('web@example.com'), 'refresh_token', '/auth/token');

        self::assertNotNull($refresh);
        self::assertEqualsWithDelta(time() + 3600, $refresh->getExpiresTime(), 10);
    }

    public function testWebLogoutRevokesRefreshTokenAndClearsCookies(): void
    {
        $this->createUser('web@example.com', [$this->createInstance('acme')]);
        $refresh = (string) $this->cookie($this->login('web@example.com'), 'refresh_token', '/auth/token')?->getValue();

        // The browser sends the /auth/logout copy of the refresh cookie (same-origin fetch, C-SEC-01).
        $logout = $this->postJson('/auth/logout', null, self::SAME_ORIGIN);
        self::assertSame(204, $logout->getStatusCode());
        foreach ([['jwt_token', '/'], ['refresh_token', '/auth/token'], ['refresh_token', '/auth/logout']] as [$name, $path]) {
            $cookie = $this->cookie($logout, $name, $path);
            self::assertNotNull($cookie, $name . ' ' . $path);
            self::assertTrue($cookie->isCleared());
        }

        // SR-C35a: the browser drops the origin's caches and storage (IndexedDB, SW) on an explicit sign-out.
        self::assertSame('"cache", "storage"', $logout->headers->get('Clear-Site-Data'));

        // W10-01: replay AS WEB (cookie, no header). With the X-Client-Type: mobile header the replay would be
        // refused as client_type_mismatch even if logout stopped revoking the family.
        $this->client->getCookieJar()->clear();
        $this->client->getCookieJar()->set(new \Symfony\Component\BrowserKit\Cookie('refresh_token', $refresh, null, '/auth/token'));
        $replay = $this->postJson('/auth/token/refresh', null, self::SAME_ORIGIN);
        self::assertSame(401, $replay->getStatusCode());
        self::assertSame('refresh_revoked', $this->json($replay)['code']);
        // SR-C36: a revoked session wipes the offline data of the origin at once.
        self::assertSame('"storage"', $replay->headers->get('Clear-Site-Data'));
    }

    /**
     * W10-01: a script in the web origin that signs out "as mobile" carries the web cookie, but a token client never
     * reads cookies: 204, no Set-Cookie, no Clear-Site-Data, and the web session keeps working.
     */
    public function testMobileHeaderLogoutWithWebCookieDoesNotEndTheWebSession(): void
    {
        $this->createUser('web@example.com', [$this->createInstance('acme')]);
        $this->login('web@example.com');

        $logout = $this->postJson('/auth/logout', null, ['HTTP_X_CLIENT_TYPE' => 'mobile']);
        self::assertSame(204, $logout->getStatusCode());
        self::assertSame([], $logout->headers->getCookies());
        self::assertFalse($logout->headers->has('Clear-Site-Data'));
        self::assertSame('0', (string) $this->em()->getConnection()->fetchOne('SELECT COUNT(*) FROM refresh_token WHERE revoked_at IS NOT NULL'));

        $web = $this->postJson('/auth/token/refresh');
        self::assertSame(200, $web->getStatusCode(), (string) $web->getContent());
    }

    /** F7a contract: login and refresh tell the client when the session (refresh family) expires, no tokens added. */
    public function testSessionResponsesCarryTheSessionExpiry(): void
    {
        $this->em()->getConnection()->executeStatement(
            "INSERT INTO jwt_session_setting (name, ttl_seconds, created_at, updated_at) VALUES ('short', 3600, NOW(), NOW())",
        );
        $this->createUser('web@example.com', [$this->createInstance('acme')]);

        foreach ([$this->login('web@example.com'), $this->postJson('/auth/token/refresh')] as $response) {
            $body = $this->json($response);
            self::assertSame(['user', 'refreshExpiresAt'], array_keys($body));
            self::assertMatchesRegularExpression('/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z\z/', (string) $body['refreshExpiresAt']);
            self::assertEqualsWithDelta(time() + 3600, strtotime((string) $body['refreshExpiresAt']), 10);
            self::assertArrayNotHasKey('token', $body);
        }

        $mobile = $this->json($this->login('web@example.com', mobile: true));
        self::assertEqualsWithDelta(time() + 3600, strtotime((string) $mobile['refreshExpiresAt']), 10);
    }

    public function testMobileLogoutRevokesRefreshTokenFromBody(): void
    {
        $this->createUser('mobile@example.com', [$this->createInstance('acme')]);
        $mobile = ['HTTP_X_CLIENT_TYPE' => 'mobile'];
        $tokens = $this->json($this->login('mobile@example.com', mobile: true));

        $logout = $this->postJson('/auth/logout', ['refresh_token' => $tokens['refresh_token']], $mobile);
        self::assertSame(204, $logout->getStatusCode());
        self::assertSame([], $logout->headers->getCookies(), 'SR-C27d: no Set-Cookie for a token client');
        self::assertSame(401, $this->postJson('/auth/token/refresh', ['refresh_token' => $tokens['refresh_token']], $mobile)->getStatusCode());

        // Idempotent: unknown / missing token is still 204.
        self::assertSame(204, $this->postJson('/auth/logout', ['refresh_token' => 'unknown'], $mobile)->getStatusCode());
        self::assertSame(204, $this->postJson('/auth/logout')->getStatusCode());
    }
}
