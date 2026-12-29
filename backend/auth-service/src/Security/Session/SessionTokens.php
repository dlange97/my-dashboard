<?php

declare(strict_types=1);

namespace App\Security\Session;

/** Access JWT + refresh token issued together. */
final readonly class SessionTokens
{
    public function __construct(
        public string $accessToken,
        public IssuedRefreshToken $refreshToken,
    ) {
    }
}
