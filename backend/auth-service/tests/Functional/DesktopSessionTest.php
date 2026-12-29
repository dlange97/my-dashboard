<?php

declare(strict_types=1);

namespace App\Tests\Functional;

/**
 * D1 (desktop architecture 2.2): `X-Client-Type: desktop` is a token client like mobile. Tokens travel in the body,
 * the refresh token only in the body, and the response never sets or clears a cookie. A desktop family is bound
 * to `desktop`: neither the web nor the mobile transport can refresh it.
 */
final class DesktopSessionTest extends AuthWebTestCase
{
    private const DESKTOP = ['HTTP_X_CLIENT_TYPE' => 'desktop'];

    public function testDesktopLoginRefreshAndLogoutUseTheBodyOnly(): void
    {
        $this->createUser('desk@example.com', [$this->createInstance('acme')]);

        $login = $this->postJson('/auth/login', ['email' => 'desk@example.com', 'password' => self::PASSWORD], self::DESKTOP);
        self::assertSame(200, $login->getStatusCode(), (string) $login->getContent());
        self::assertSame([], $login->headers->getCookies(), 'no Set-Cookie for desktop');
        $tokens = $this->json($login);
        self::assertEqualsCanonicalizing(['token', 'refresh_token', 'user', 'refreshExpiresAt'], array_keys($tokens));
        self::assertSame(
            'desktop',
            $this->em()->getConnection()->fetchOne('SELECT client_type FROM refresh_token WHERE token_hash = ?', [hash('sha256', (string) $tokens['refresh_token'])]),
        );

        $refresh = $this->postJson('/auth/token/refresh', ['refresh_token' => $tokens['refresh_token']], self::DESKTOP + self::SAME_ORIGIN);
        self::assertSame(200, $refresh->getStatusCode(), (string) $refresh->getContent());
        self::assertSame([], $refresh->headers->getCookies());
        $rotated = $this->json($refresh);
        self::assertArrayHasKey('token', $rotated);
        self::assertNotSame($tokens['refresh_token'], $rotated['refresh_token']);

        $logout = $this->postJson('/auth/logout', ['refresh_token' => $rotated['refresh_token']], self::DESKTOP + self::SAME_ORIGIN);
        self::assertSame(204, $logout->getStatusCode());
        self::assertSame([], $logout->headers->getCookies());
        self::assertFalse($logout->headers->has('Clear-Site-Data'), 'a token client never gets Clear-Site-Data');

        $after = $this->postJson('/auth/token/refresh', ['refresh_token' => $rotated['refresh_token']], self::DESKTOP);
        self::assertSame('refresh_revoked', $this->json($after)['code']);
        self::assertSame([], $after->headers->getCookies());
    }

    public function testDesktopFamilyCannotBeRefreshedAsMobile(): void
    {
        $this->createUser('desk@example.com', [$this->createInstance('acme')]);
        $tokens = $this->json($this->postJson('/auth/login', ['email' => 'desk@example.com', 'password' => self::PASSWORD], self::DESKTOP));

        $mobile = $this->postJson('/auth/token/refresh', ['refresh_token' => $tokens['refresh_token']], ['HTTP_X_CLIENT_TYPE' => 'mobile']);
        self::assertSame('client_type_mismatch', $this->json($mobile)['code']);

        $desktop = $this->postJson('/auth/token/refresh', ['refresh_token' => $tokens['refresh_token']], self::DESKTOP);
        self::assertSame(200, $desktop->getStatusCode(), 'the mismatch keeps the family');
    }

    public function testDesktopHeaderIsCaseSensitive(): void
    {
        $this->createUser('desk@example.com', [$this->createInstance('acme')]);

        $login = $this->postJson('/auth/login', ['email' => 'desk@example.com', 'password' => self::PASSWORD], ['HTTP_X_CLIENT_TYPE' => 'Desktop']);

        self::assertSame(['user', 'refreshExpiresAt'], array_keys($this->json($login)), 'anything but the exact value is web');
        self::assertNotNull($this->cookie($login, 'refresh_token', '/auth/token'));
    }

    /** D1: API calls from the Tauri webview pass CORS without credentials; look-alike origins do not. */
    public function testCorsAllowsTheDesktopWebviewOriginsWithoutCredentials(): void
    {
        foreach (['https://tauri.localhost' => true, 'tauri://localhost' => true, 'http://tauri.localhost' => false, 'tauri://localhost.evil.example' => false] as $origin => $allowed) {
            $this->client->request('OPTIONS', '/auth/me', server: [
                'HTTP_ORIGIN' => $origin, 'HTTP_ACCESS_CONTROL_REQUEST_METHOD' => 'GET', 'HTTP_ACCESS_CONTROL_REQUEST_HEADERS' => 'authorization, x-client-type',
            ]);
            $response = $this->client->getResponse();
            self::assertSame($allowed ? $origin : null, $response->headers->get('Access-Control-Allow-Origin'), $origin);
            self::assertNull($response->headers->get('Access-Control-Allow-Credentials'), $origin);
        }
    }
}
