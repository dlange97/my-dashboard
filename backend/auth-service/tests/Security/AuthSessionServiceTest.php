<?php

declare(strict_types=1);

namespace App\Tests\Security;

use App\Security\Session\AuthSessionService;
use App\Security\Session\IssuedRefreshToken;
use App\Security\Session\RefreshTokenManager;
use App\Security\Session\SessionClientType;
use App\Security\Session\SessionTokens;
use App\Service\UserSerializer;
use Lexik\Bundle\JWTAuthenticationBundle\Services\JWTTokenManagerInterface;
use PHPUnit\Framework\TestCase;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;

final class AuthSessionServiceTest extends TestCase
{
    private function service(string $env): AuthSessionService
    {
        $settings = $this->createMock(\App\Repository\JwtSessionSettingRepository::class);

        return new AuthSessionService(
            $this->createMock(JWTTokenManagerInterface::class),
            new RefreshTokenManager(
                $this->createMock(\App\Repository\RefreshTokenRepository::class),
                new \App\Service\JwtSessionTtlResolver($settings, new \Psr\Log\NullLogger(), 3600),
                new \Symfony\Component\Clock\MockClock(),
                new \Psr\Log\NullLogger(),
            ),
            new UserSerializer(new \App\Security\PermissionService()),
            $env,
        );
    }

    public function testCookiesAreSecureOutsideDevAndTest(): void
    {
        $tokens = new SessionTokens('jwt', new IssuedRefreshToken('r', 'f', new \DateTimeImmutable('+1 day')));

        foreach (['prod' => true, 'dev' => false, 'test' => false] as $env => $secure) {
            $response = new Response();
            $this->service($env)->applyCookies($response, $tokens);
            $cookies = $response->headers->getCookies();
            self::assertCount(3, $cookies);
            foreach ($cookies as $cookie) {
                self::assertSame($secure, $cookie->isSecure(), $env . ' ' . $cookie->getName());
                self::assertTrue($cookie->isHttpOnly());
            }
        }
    }

    public function testClientTypeIsAnExactMatchAndDefaultsToWeb(): void
    {
        $service = $this->service('test');
        $request = static fn (?string $header): Request => new Request(server: $header === null ? [] : ['HTTP_X_CLIENT_TYPE' => $header]);

        self::assertSame(SessionClientType::Mobile, $service->clientType($request('mobile')));
        self::assertTrue($service->isTokenClient($request('mobile')));
        self::assertSame(SessionClientType::Desktop, $service->clientType($request('desktop')));
        self::assertTrue($service->isTokenClient($request('desktop')));
        foreach ([null, '', 'web', ' Mobile ', 'MOBILE', 'Desktop', 'desktop ', 'mobile,web'] as $header) {
            self::assertSame(SessionClientType::Web, $service->clientType($request($header)), var_export($header, true));
            self::assertFalse($service->isTokenClient($request($header)));
        }
    }

    public function testTokenClientReadsTheRefreshTokenOnlyFromTheBody(): void
    {
        $service = $this->service('test');
        $mobile  = ['HTTP_X_CLIENT_TYPE' => 'mobile'];

        self::assertSame('body', $service->refreshTokenFromRequest(new Request(
            cookies: ['refresh_token' => 'cookie'],
            server: $mobile,
            content: '{"refresh_token":"body"}',
        )));
        // SR-C27: the cookie is ignored for a token client (no cookie-to-body upgrade).
        self::assertNull($service->refreshTokenFromRequest(new Request(cookies: ['refresh_token' => 'cookie'], server: $mobile)));
        self::assertNull($service->refreshTokenFromRequest(new Request(server: $mobile, content: '{"refresh_token":""}')));
        self::assertNull($service->refreshTokenFromRequest(new Request(server: $mobile, content: '"text"')));

        $this->expectException(\JsonException::class);
        $service->refreshTokenFromRequest(new Request(server: $mobile, content: '{bad'));
    }

    public function testWebClientReadsTheRefreshTokenOnlyFromTheCookie(): void
    {
        $service = $this->service('test');

        self::assertSame('cookie', $service->refreshTokenFromRequest(new Request(
            cookies: ['refresh_token' => 'cookie'],
            content: '{"refresh_token":"body"}',
        )));
        self::assertNull($service->refreshTokenFromRequest(new Request(content: '{"refresh_token":"body"}')));
        // The body of a web request is not parsed at all.
        self::assertNull($service->refreshTokenFromRequest(new Request(content: '{bad')));
        self::assertNull($service->refreshTokenFromRequest(new Request()));
    }
}
