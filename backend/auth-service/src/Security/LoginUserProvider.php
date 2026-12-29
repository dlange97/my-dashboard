<?php

declare(strict_types=1);

namespace App\Security;

use App\Entity\User;
use App\Repository\UserRepository;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\Security\Core\Exception\UnsupportedUserException;
use Symfony\Component\Security\Core\User\PasswordAuthenticatedUserInterface;
use Symfony\Component\Security\Core\User\PasswordUpgraderInterface;
use Symfony\Component\Security\Core\User\UserInterface;
use Symfony\Component\Security\Core\User\UserProviderInterface;

/**
 * User provider of the LOGIN firewall only (SEC-04). For an unknown e-mail (and for an account that
 * has no password yet) it returns an inactive decoy with a real password hash, so the password
 * check costs the same time as for a real account and the answer is the same "Invalid credentials.".
 * The decoy can never authenticate: its hash comes from a random secret and it is inactive.
 *
 * Never use this provider for the JWT firewall: there an unknown identity must stay unknown.
 *
 * @implements UserProviderInterface<User>
 */
final class LoginUserProvider implements UserProviderInterface, PasswordUpgraderInterface
{
    private const DECOY_ID = 'login-decoy';

    /**
     * bcrypt (cost 13 = the "auto" hasher of password_hashers in dev and prod) of a random 256-bit secret
     * that was thrown away right after hashing, so nobody can log in with it. A CONSTANT on purpose
     * (W6-01): PHP-FPM drops static state after every request, so computing the hash lazily made an
     * unknown e-mail cost one hash MORE than a known one (measured +0.6 s). Now both cost exactly one
     * verification. LoginUserProviderTest pins the cost to the configured hasher (needsRehash false).
     * Regenerate when the algorithm or cost in security.yaml changes.
     */
    public const DECOY_HASH = '$2y$13$ufDtRVF1iEPkHjc9L3S9Q.48BuIDQqZQDO4XuPmrmFR5l2Z5VVVeG';

    public function __construct(
        private readonly UserRepository $users,
        private readonly EntityManagerInterface $em,
    ) {
    }

    public function loadUserByIdentifier(string $identifier): UserInterface
    {
        $user = $this->users->findByEmail(trim($identifier));
        if ($user !== null && $user->getPassword() !== null && $user->getPassword() !== '') {
            return $user;
        }

        return $this->decoy($identifier);
    }

    public function refreshUser(UserInterface $user): UserInterface
    {
        if (!$user instanceof User) {
            throw new UnsupportedUserException(sprintf('Unsupported user class "%s".', $user::class));
        }

        return $user;
    }

    public function supportsClass(string $class): bool
    {
        return $class === User::class || is_subclass_of($class, User::class);
    }

    public function upgradePassword(PasswordAuthenticatedUserInterface $user, string $newHashedPassword): void
    {
        if (!$user instanceof User || $user->getId() === self::DECOY_ID) {
            return;
        }

        $user->setPassword($newHashedPassword);
        $this->em->flush();
    }

    private function decoy(string $identifier): User
    {
        $decoy = new User();
        $decoy->setId(self::DECOY_ID);
        $decoy->setEmail(mb_substr($identifier, 0, 180));
        $decoy->setStatus(User::STATUS_INACTIVE);
        $decoy->setPassword(self::DECOY_HASH);

        return $decoy;
    }
}
