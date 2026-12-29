<?php

declare(strict_types=1);

namespace App\Tests\Security;

use App\Entity\User;
use App\Repository\UserRepository;
use App\Security\LoginUserProvider;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\TestCase;
use Symfony\Component\PasswordHasher\Hasher\PasswordHasherFactory;
use Symfony\Component\Security\Core\User\PasswordAuthenticatedUserInterface;

/** W6-01 (SEC-04): the decoy is a precomputed hash, so no request ever hashes anything extra. */
final class LoginUserProviderTest extends TestCase
{
    public function testDecoyHashMatchesTheProductionHasherCost(): void
    {
        // The "auto" hasher of password_hashers (dev and prod); the test env uses a cheaper one on purpose.
        $hasher = (new PasswordHasherFactory([
            PasswordAuthenticatedUserInterface::class => ['algorithm' => 'auto'],
        ]))->getPasswordHasher(PasswordAuthenticatedUserInterface::class);

        self::assertFalse(
            $hasher->needsRehash(LoginUserProvider::DECOY_HASH),
            'DECOY_HASH no longer matches the configured algorithm/cost: regenerate it (timing side channel).',
        );
        self::assertFalse(password_verify('', LoginUserProvider::DECOY_HASH));
        self::assertFalse(password_verify('password', LoginUserProvider::DECOY_HASH));
    }

    public function testUnknownEmailGetsAnInactiveDecoyWithTheConstantHash(): void
    {
        $users = $this->createStub(UserRepository::class);
        $users->method('findByEmail')->willReturn(null);
        $provider = new LoginUserProvider($users, $this->createStub(EntityManagerInterface::class));

        $first = $provider->loadUserByIdentifier('ghost@example.test');
        $second = $provider->loadUserByIdentifier('other@example.test');

        foreach ([$first, $second] as $decoy) {
            self::assertInstanceOf(User::class, $decoy);
            self::assertFalse($decoy->isActive());
            self::assertSame(LoginUserProvider::DECOY_HASH, $decoy->getPassword());
        }
    }

    public function testAccountWithoutPasswordGetsTheDecoyToo(): void
    {
        $invited = new User();
        $invited->setEmail('invited@example.test');
        $invited->setPassword(null);

        $users = $this->createStub(UserRepository::class);
        $users->method('findByEmail')->willReturn($invited);
        $provider = new LoginUserProvider($users, $this->createStub(EntityManagerInterface::class));

        self::assertSame(LoginUserProvider::DECOY_HASH, $provider->loadUserByIdentifier('invited@example.test')->getPassword());
    }

    public function testRealAccountIsReturnedAsIs(): void
    {
        $real = new User();
        $real->setEmail('real@example.test');
        $real->setPassword('$2y$13$realhashrealhashrealhashrealhashrealhashrealhashrealhash');

        $users = $this->createStub(UserRepository::class);
        $users->method('findByEmail')->willReturn($real);
        $provider = new LoginUserProvider($users, $this->createStub(EntityManagerInterface::class));

        self::assertSame($real, $provider->loadUserByIdentifier(' real@example.test '));
    }
}
