<?php

declare(strict_types=1);

namespace App\Tests\Command;

use App\Command\CreateTestUserCommand;
use PHPUnit\Framework\TestCase;
use Symfony\Component\DependencyInjection\Attribute\When;

/** SEC-19: the helper that creates admin accounts is never registered outside dev and test. */
final class CreateTestUserCommandRegistrationTest extends TestCase
{
    public function testCommandIsRegisteredOnlyInDevAndTest(): void
    {
        $environments = array_map(
            static fn (\ReflectionAttribute $a): string => $a->newInstance()->env,
            (new \ReflectionClass(CreateTestUserCommand::class))->getAttributes(When::class),
        );
        sort($environments);

        self::assertSame(['dev', 'test'], $environments);
    }

    public function testCredentialsHaveNoDefaults(): void
    {
        $definition = (new CreateTestUserCommand(
            $this->createMock(\Doctrine\ORM\EntityManagerInterface::class),
            $this->createMock(\App\Repository\UserRepository::class),
            $this->createMock(\Symfony\Component\PasswordHasher\Hasher\UserPasswordHasherInterface::class),
        ))->getDefinition();

        self::assertNull($definition->getOption('email')->getDefault());
        self::assertNull($definition->getOption('password')->getDefault());
    }
}
