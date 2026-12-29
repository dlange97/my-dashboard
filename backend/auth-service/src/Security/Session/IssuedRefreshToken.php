<?php

declare(strict_types=1);

namespace App\Security\Session;

/** A freshly issued refresh token. `token` is the only copy of the plain value. */
final readonly class IssuedRefreshToken
{
    public function __construct(
        public string $token,
        public string $familyId,
        public \DateTimeImmutable $expiresAt,
    ) {
    }
}
