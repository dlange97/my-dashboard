<?php

declare(strict_types=1);

namespace App\Security\Session;

use App\Entity\User;
use App\Service\UserSerializer;
use Lexik\Bundle\JWTAuthenticationBundle\Services\JWTTokenManagerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\HttpFoundation\Cookie;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Session transport for web and token clients (contract K1, SR-C27).
 *
 * Web (default): tokens only in httpOnly cookies, never in the body.
 *  - `jwt_token`     access JWT, Path=/, SameSite=Lax (as before), lifetime = session TTL
 *    (the JWT inside expires after JWT_TOKEN_TTL; the client then calls the refresh endpoint);
 *  - `refresh_token` Path=/auth/token, SameSite=Strict, lifetime = refresh token expiry;
 *  - `refresh_token` Path=/auth/logout, a second copy with identical attributes, so that
 *    POST /auth/logout can revoke the session (a cookie scoped to /auth/token is not sent there).
 *  All cookies are `Secure` outside dev/test. The refresh token is read ONLY from the cookie.
 *
 * Token clients (`X-Client-Type: mobile` or `desktop`, see SessionClientType): `token` and `refresh_token` in the body,
 * never a cookie. The refresh token is read ONLY from the body: a script in the web origin that adds the
 * header gets no tokens out of the httpOnly cookie (SR-C27, T-33).
 */
final readonly class AuthSessionService
{
    public const CLIENT_TYPE_HEADER = SessionClientType::HEADER;
    public const ACCESS_COOKIE = 'jwt_token';
    public const REFRESH_COOKIE = 'refresh_token';
    public const REFRESH_COOKIE_PATH = '/auth/token';
    public const LOGOUT_COOKIE_PATH = '/auth/logout';
    public const REFRESH_BODY_FIELD = 'refresh_token';
    public const ACCESS_BODY_FIELD = 'token';
    /** SR-C35a: explicit web sign-out. */
    public const CLEAR_SITE_DATA_LOGOUT = '"cache", "storage"';
    /** SR-C36: a refresh refused for a security reason (revoked, reused, inactive account): wipe offline data now. */
    public const CLEAR_SITE_DATA_REVOKED = '"storage"';

    /**
     * L2 (D-L13, SR-L28, U-3): cookie of the Mercure subscriber token (web only). Outside dev/test: `__Host-` prefix
     * (Secure, Path=/, no Domain = host-only, so a sibling subdomain cannot toss it). In dev/test the plain name
     * without Secure: the dev stack runs on http://*.mydashboard.local. The name follows the same decision as
     * `Secure` (secureCookies()), so the two cannot diverge; nginx and the hub accept only the name of their environment.
     */
    public const LIVE_COOKIE_SECURE = '__Host-mercure_access_token';
    public const LIVE_COOKIE_INSECURE = 'mercure_access_token';

    private const INSECURE_ENVIRONMENTS = ['dev', 'test'];

    public function __construct(
        private JWTTokenManagerInterface $jwtManager,
        private RefreshTokenManager $refreshTokens,
        private UserSerializer $userSerializer,
        #[Autowire('%kernel.environment%')] private string $environment,
    ) {
    }

    public function clientType(Request $request): SessionClientType
    {
        return SessionClientType::fromRequest($request);
    }

    public function isTokenClient(Request $request): bool
    {
        return $this->clientType($request)->isTokenClient();
    }

    /** New login session: new refresh token family bound to the client type of the request. */
    public function start(User $user, Request $request): SessionTokens
    {
        return new SessionTokens(
            $this->jwtManager->create($user),
            $this->refreshTokens->issue($user, $this->clientType($request)),
        );
    }

    /**
     * Rotates the refresh token and issues a new access token with fresh claims.
     *
     * @throws InvalidRefreshTokenException
     */
    public function refresh(string $refreshToken, SessionClientType $clientType): SessionResult
    {
        $rotated = $this->refreshTokens->rotate($refreshToken, $clientType);

        return new SessionResult(
            $rotated->user,
            new SessionTokens($this->jwtManager->create($rotated->user), $rotated->refreshToken),
        );
    }

    public function end(?string $refreshToken): void
    {
        if ($refreshToken !== null && $refreshToken !== '') {
            $this->refreshTokens->revoke($refreshToken);
        }
    }

    /**
     * Builds the session response: `{ ...$body, user }` (+ `token`, `refresh_token` for token clients).
     *
     * @param array<string, mixed> $body
     */
    public function createResponse(
        Request $request,
        User $user,
        SessionTokens $tokens,
        array $body = [],
        int $status = Response::HTTP_OK,
    ): JsonResponse {
        $body['user'] = $this->userSerializer->serialize($user);
        $body['refreshExpiresAt'] = $this->refreshExpiresAt($tokens->refreshToken);

        $tokenClient = $this->isTokenClient($request);
        if ($tokenClient) {
            $body[self::ACCESS_BODY_FIELD]  = $tokens->accessToken;
            $body[self::REFRESH_BODY_FIELD] = $tokens->refreshToken->token;
        }

        $response = new JsonResponse($body, $status);
        $response->headers->set('Cache-Control', 'no-store');

        if (!$tokenClient) {
            $this->applyCookies($response, $tokens);
        }

        return $response;
    }

    /**
     * When the session (refresh token family) expires, as absolute ISO 8601 UTC (`2027-01-23T10:00:00Z`), for the
     * offline retention of the clients (SR-C38: the local copy lives at most min(30 days, session TTL)); the client
     * compares it with its own clock with a tolerance. The refresh TTL slides with every rotation, so this is the
     * expiry of the token just issued. No token material.
     */
    public function refreshExpiresAt(IssuedRefreshToken $refreshToken): string
    {
        return $refreshToken->expiresAt->setTimezone(new \DateTimeZone('UTC'))->format('Y-m-d\TH:i:s\Z');
    }

    /**
     * SR-C35a: an explicit web sign-out asks the browser to drop the origin's HTTP cache and storage (IndexedDB with the
     * offline copy and queue, localStorage, the service worker registration). Not `"cookies"`: that directive applies to
     * the whole registrable domain (other subdomains/instances in the same browser would be signed out); the session
     * cookies are cleared explicitly by clearCookies(). The client wipes its own data too (support is incomplete).
     */
    public function applyClearSiteData(Response $response, string $directives = self::CLEAR_SITE_DATA_LOGOUT): void
    {
        $response->headers->set('Clear-Site-Data', $directives);
    }

    public function applyCookies(Response $response, SessionTokens $tokens): void
    {
        $expiresAt = $tokens->refreshToken->expiresAt;

        $response->headers->setCookie($this->accessCookie($tokens->accessToken, $expiresAt));
        foreach ([self::REFRESH_COOKIE_PATH, self::LOGOUT_COOKIE_PATH] as $path) {
            $response->headers->setCookie($this->refreshCookie($tokens->refreshToken->token, $expiresAt, $path));
        }
    }

    public function clearCookies(Response $response): void
    {
        // Expiry in the past (1 s after the epoch; 0 would mean a session cookie).
        $past = new \DateTimeImmutable('@1');

        $response->headers->setCookie($this->accessCookie('', $past));
        foreach ([self::REFRESH_COOKIE_PATH, self::LOGOUT_COOKIE_PATH] as $path) {
            $response->headers->setCookie($this->refreshCookie('', $past, $path));
        }
        // SR-L28 / SR-L35: the hub token goes with the session.
        $response->headers->setCookie($this->liveCookie('', $past));
    }

    public function liveCookieName(): string
    {
        return $this->secureCookies() ? self::LIVE_COOKIE_SECURE : self::LIVE_COOKIE_INSECURE;
    }

    /** L2 (SR-L06, SR-L28): the subscriber token for the web client; never for a token client. */
    public function applyLiveCookie(Response $response, string $token, \DateTimeImmutable $expiresAt): void
    {
        $response->headers->setCookie($this->liveCookie($token, $expiresAt));
    }

    /**
     * Refresh token by transport (SR-C27b): token clients ONLY from the JSON body (`refresh_token`),
     * the web client ONLY from the `refresh_token` cookie (the body is not even parsed).
     *
     * @throws \JsonException when a token client sends a body that is not valid JSON
     */
    public function refreshTokenFromRequest(Request $request): ?string
    {
        if (!$this->isTokenClient($request)) {
            $cookie = $request->cookies->get(self::REFRESH_COOKIE);

            return is_string($cookie) && $cookie !== '' ? $cookie : null;
        }

        $content = trim($request->getContent());
        if ($content === '') {
            return null;
        }

        $data = json_decode($content, true, 512, JSON_THROW_ON_ERROR);
        $token = is_array($data) ? ($data[self::REFRESH_BODY_FIELD] ?? null) : null;

        return is_string($token) && $token !== '' ? $token : null;
    }

    private function accessCookie(string $value, \DateTimeImmutable $expiresAt): Cookie
    {
        return Cookie::create(self::ACCESS_COOKIE)
            ->withValue($value)
            ->withExpires($expiresAt)
            ->withPath('/')
            ->withSecure($this->secureCookies())
            ->withHttpOnly(true)
            ->withSameSite(Cookie::SAMESITE_LAX);
    }

    private function refreshCookie(string $value, \DateTimeImmutable $expiresAt, string $path): Cookie
    {
        return Cookie::create(self::REFRESH_COOKIE)
            ->withValue($value)
            ->withExpires($expiresAt)
            ->withPath($path)
            ->withSecure($this->secureCookies())
            ->withHttpOnly(true)
            ->withSameSite(Cookie::SAMESITE_STRICT);
    }

    private function liveCookie(string $value, \DateTimeImmutable $expiresAt): Cookie
    {
        // Path=/ is required by the __Host- prefix; nginx forwards this cookie ONLY to the hub location and strips it
        // from every other upstream (fastcgi-symfony.conf, the SPA proxy). Max-Age follows the token expiry.
        return Cookie::create($this->liveCookieName())
            ->withValue($value)
            ->withExpires($expiresAt)
            ->withPath('/')
            ->withDomain(null)
            ->withSecure($this->secureCookies())
            ->withHttpOnly(true)
            ->withSameSite(Cookie::SAMESITE_STRICT);
    }

    private function secureCookies(): bool
    {
        return !in_array($this->environment, self::INSECURE_ENVIRONMENTS, true);
    }
}
