<?php

declare(strict_types=1);

namespace App\Tests;

use App\Schedule;
use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Console\Tester\CommandTester;

/**
 * The maintenance jobs are registered in the `default` schedule (W5) and point at real commands.
 */
final class ScheduleTest extends KernelTestCase
{
    public function testMaintenanceJobsAreScheduledDaily(): void
    {
        self::bootKernel();
        $application = new Application(self::$kernel);

        $tester = new CommandTester($application->find('debug:scheduler'));
        $tester->execute(['schedule' => ['default']]);
        $display = $tester->getDisplay();

        self::assertNotEmpty(Schedule::JOBS);
        foreach (Schedule::JOBS as $command => $at) {
            self::assertStringContainsString($command, $display);
            self::assertStringContainsString('every 1 day', $display);
            $name = strtok($command, ' ');
            self::assertIsString($name);
            self::assertTrue($application->has($name), sprintf('Scheduled command "%s" does not exist.', $name));
        }
    }

    /** K33 / L2-04: the UserDeactivated outbox relay runs every 30 s. */
    public function testOutboxRelayIsScheduled(): void
    {
        self::bootKernel();
        $application = new Application(self::$kernel);

        $tester = new CommandTester($application->find('debug:scheduler'));
        $tester->execute(['schedule' => ['default']]);

        self::assertSame(['app:relay-user-deactivations' => '30 seconds'], Schedule::FREQUENT_JOBS);
        self::assertStringContainsString('every 30 seconds', $tester->getDisplay());
        self::assertStringContainsString('app:relay-user-deactivations', $tester->getDisplay());
        self::assertTrue($application->has('app:relay-user-deactivations'));
    }
}
