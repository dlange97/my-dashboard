<?php

declare(strict_types=1);

namespace App\Security\Session;

use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\HttpFoundation\Request;

/**
 * C-SEC-01: when may a web session response clear the browser (Set-Cookie clearing, `Clear-Site-Data`)?
 *
 * Only for a request that (a) comes from our own front end and (b) carries a session cookie:
 * - `Sec-Fetch-Site: same-origin` (every current browser sends Fetch Metadata), or, without Fetch Metadata,
 *   an `Origin` on the CORS allowlist (`CORS_ALLOW_ORIGIN`, the same regex and flags as nelmio_cors);
 * - the `refresh_token` or `jwt_token` cookie (SameSite Strict / Lax: a browser does not send them with a
 *   cross-site POST, so their presence is a second same-site signal).
 *
 * A cross-site form POST (CSRF) therefore gets a bare response: it cannot sign the user out, nor wipe the offline
 * queue of the PWA. Token clients (mobile, desktop) never get these headers anyway.
 */
final readonly class SessionOriginPolicy
{
    public function __construct(
        #[Autowire('%env(string:CORS_ALLOW_ORIGIN)%')] private string $allowedOrigin,
    ) {
    }

    public function maySideEffect(Request $request): bool
    {
        return $this->isSameOrigin($request) && $this->hasSessionCookie($request);
    }

    public function isSameOrigin(Request $request): bool
    {
        // A front end on another host is still ours when its Origin is allowlisted (Sec-Fetch-Site: same-site/cross-site).
        return $request->headers->get('Sec-Fetch-Site') === 'same-origin'
            || $this->isAllowedOrigin($request->headers->get('Origin'));
    }

    private function isAllowedOrigin(?string $origin): bool
    {
        $pattern = trim($this->allowedOrigin);
        if ($origin === null || $origin === '' || $origin === 'null' || $pattern === '') {
            return false;
        }

        // nelmio_cors (origin_regex: true) matches with preg_match('{' . $regex . '}i').
        return @preg_match('{' . $pattern . '}i', $origin) === 1;
    }

    private function hasSessionCookie(Request $request): bool
    {
        foreach ([AuthSessionService::REFRESH_COOKIE, AuthSessionService::ACCESS_COOKIE] as $name) {
            $value = $request->cookies->get($name);
            if (is_string($value) && $value !== '') {
                return true;
            }
        }

        return false;
    }
}
