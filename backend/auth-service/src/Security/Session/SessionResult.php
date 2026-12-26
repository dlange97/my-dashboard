<?php

declare(strict_types=1);

namespace App\Security\Session;

use App\Entity\User;

final readonly class SessionResult
{
    public function __construct(
        public User $user,
        public SessionTokens $tokens,
    ) {
    }
}
