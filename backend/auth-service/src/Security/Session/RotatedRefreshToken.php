<?php

declare(strict_types=1);

namespace App\Security\Session;

use App\Entity\User;

final readonly class RotatedRefreshToken
{
    public function __construct(
        public User $user,
        public IssuedRefreshToken $refreshToken,
    ) {
    }
}
