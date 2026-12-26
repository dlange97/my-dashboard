<?php

declare(strict_types=1);

namespace App\Security;

use App\Entity\User;
use Symfony\Component\Security\Core\Authentication\Token\TokenInterface;
use Symfony\Component\Security\Core\Exception\BadCredentialsException;
use Symfony\Component\Security\Core\User\UserCheckerInterface;
use Symfony\Component\Security\Core\User\UserInterface;

/**
 * SEC-04: the account status is checked AFTER the credentials (checkPostAuth), and an inactive
 * account answers with the same BadCredentialsException as a wrong password. A pre-auth check
 * would tell anyone, without knowing the password, which e-mails belong to deactivated accounts.
 */
final class UserChecker implements UserCheckerInterface
{
    public function checkPreAuth(UserInterface $user): void
    {
    }

    public function checkPostAuth(UserInterface $user, ?TokenInterface $token = null): void
    {
        if ($user instanceof User && !$user->isActive()) {
            throw new BadCredentialsException('Invalid credentials.');
        }
    }
}
