<?php

declare(strict_types=1);

namespace App\Tests\Functional;

use App\Entity\User;
use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Component\Console\Tester\CommandTester;

/** SEC-02: app:platform:grant / app:platform:revoke are the only way to (un)assign the platform role. */
final class PlatformRoleCommandTest extends AuthApiTestCase
{
    public function testGrantAndRevoke(): void
    {
        $this->member('admin@alpha.test', ['ROLE_ADMIN']);
        $this->tokenFor('admin@alpha.test'); // a live session

        self::assertSame(0, $this->runConsoleCommand('app:platform:grant', 'admin@alpha.test'));
        self::assertSame(['ROLE_ADMIN', 'ROLE_PLATFORM'], $this->storedRoles('admin@alpha.test'));
        self::assertContains('platform.manage', $this->json($this->call($this->tokenFor('admin@alpha.test'), 'GET', '/auth/me'))['user']['permissions']);

        // idempotent
        self::assertSame(0, $this->runConsoleCommand('app:platform:grant', 'admin@alpha.test'));
        self::assertSame(['ROLE_ADMIN', 'ROLE_PLATFORM'], $this->storedRoles('admin@alpha.test'));

        self::assertSame(0, $this->runConsoleCommand('app:platform:revoke', 'admin@alpha.test'));
        self::assertSame(['ROLE_ADMIN'], $this->storedRoles('admin@alpha.test'));
        // sessions ended: the refresh tokens of the account are revoked
        self::assertSame(0, (int) $this->em()->getConnection()->fetchOne(
            'SELECT COUNT(*) FROM refresh_token t JOIN `user` u ON u.id = t.user_id WHERE u.email = ? AND t.revoked_at IS NULL',
            ['admin@alpha.test'],
        ));
    }

    public function testUnknownAndInactiveAccountsAreRefused(): void
    {
        $this->createUser('off@alpha.test', [$this->instance], 'ROLE_ADMIN', $this->instanceId(), User::STATUS_INACTIVE);

        self::assertNotSame(0, $this->runConsoleCommand('app:platform:grant', 'ghost@alpha.test'));
        self::assertNotSame(0, $this->runConsoleCommand('app:platform:grant', 'off@alpha.test'));
        self::assertSame(['ROLE_ADMIN'], $this->storedRoles('off@alpha.test'));
    }

    private function runConsoleCommand(string $name, string $email): int
    {
        $application = new Application(static::$kernel);
        $tester = new CommandTester($application->find($name));

        return $tester->execute(['email' => $email]);
    }

    /** @return list<string> */
    private function storedRoles(string $email): array
    {
        $this->em()->clear();
        $user = $this->em()->getRepository(User::class)->findOneBy(['email' => $email]);
        self::assertNotNull($user);

        return $user->getStoredRoles();
    }
}
