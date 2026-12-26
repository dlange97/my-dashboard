<?php

declare(strict_types=1);

namespace App\Tests\Functional;

use App\Entity\Instance;
use App\Entity\User;
use App\Security\PermissionService;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Tester\CommandTester;

/** Bootstrap of a new installation (there is no public sign-up). */
final class CreateInstanceCommandTest extends AuthWebTestCase
{
    private const OPTIONS = ['--name' => 'Home', '--subdomain' => 'Home', '--email' => 'owner@example.com'];

    private function tester(): CommandTester
    {
        return new CommandTester((new Application(static::$kernel))->find('app:create-instance'));
    }

    public function testCreatesTheInstanceWithItsAdministrator(): void
    {
        $tester = $this->tester();
        $tester->setInputs(['A-long-password-1', 'A-long-password-1']);

        self::assertSame(Command::SUCCESS, $tester->execute(self::OPTIONS));
        self::assertStringNotContainsString('A-long-password-1', $tester->getDisplay());

        $em = static::getContainer()->get(EntityManagerInterface::class);
        $instance = $em->getRepository(Instance::class)->findOneBy(['subdomain' => 'home']);
        $user = $em->getRepository(User::class)->findOneBy(['email' => 'owner@example.com']);
        self::assertNotNull($instance);
        self::assertNotNull($user);
        self::assertSame($instance->getId(), $user->getInstanceId());
        self::assertContains(PermissionService::ROLE_ADMIN, $user->getStoredRoles());
        self::assertNotContains(PermissionService::ROLE_PLATFORM, $user->getStoredRoles());

        $again = $this->tester();
        self::assertSame(Command::FAILURE, $again->execute(self::OPTIONS));
    }

    public function testRejectsAShortPasswordAndNonInteractiveUse(): void
    {
        $tester = $this->tester();
        $tester->setInputs(['short']);
        self::assertSame(Command::INVALID, $tester->execute(self::OPTIONS));
        $mistyped = $this->tester();
        $mistyped->setInputs(['A-long-password-1', 'A-long-password-2']);
        self::assertSame(Command::INVALID, $mistyped->execute(self::OPTIONS));
        self::assertSame(Command::INVALID, $this->tester()->execute(self::OPTIONS, ['interactive' => false]));

        $em = static::getContainer()->get(EntityManagerInterface::class);
        self::assertSame(0, $em->getRepository(Instance::class)->count([]));
    }
}
