<?php

declare(strict_types=1);

namespace App\Security\Session;

use Symfony\Component\HttpFoundation\Request;

/**
 * Session transport of a client (contract K1, SR-C27).
 *
 * - Web: tokens only in httpOnly cookies, the refresh token is read only from the cookie.
 * - Token clients (mobile, desktop): tokens only in the body, the refresh token is read only from the body,
 *   cookies are ignored and never set.
 *
 * The value is stored with every refresh token (`refresh_token.client_type`): a family issued to one
 * transport cannot be refreshed through another. To add a token client add a case
 * here and list it in isTokenClient().
 */
enum SessionClientType: string
{
    case Web = 'web';
    case Mobile = 'mobile';
    /** D1: Tauri desktop app; login, refresh and logout are sent by the Rust side, tokens never reach the webview. */
    case Desktop = 'desktop';

    public const HEADER = 'X-Client-Type';

    /** Exact, case-sensitive match of the header; any other value (or none) is the web client. */
    public static function fromRequest(Request $request): self
    {
        $value = $request->headers->get(self::HEADER);
        $type  = is_string($value) ? self::tryFrom($value) : null;

        return $type !== null && $type->isTokenClient() ? $type : self::Web;
    }

    public function isTokenClient(): bool
    {
        return match ($this) {
            self::Mobile, self::Desktop => true,
            self::Web    => false,
        };
    }
}
