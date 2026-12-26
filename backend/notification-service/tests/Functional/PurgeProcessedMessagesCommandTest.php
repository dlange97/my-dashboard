<?php

declare(strict_types=1);

namespace App\Tests\Functional;

use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Tester\CommandTester;

final class PurgeProcessedMessagesCommandTest extends NotificationWebTestCase
{
    public function testDeletesOnlyMarkersOlderThanTheRetention(): void
    {
        $this->insertMarker('00000000-0000-7000-8000-000000000001', '-120 days');
        $this->insertMarker('00000000-0000-7000-8000-000000000002', '-91 days');
        $this->insertMarker('00000000-0000-7000-8000-000000000003', '-89 days');
        $this->insertMarker('00000000-0000-7000-8000-000000000004', '-1 hour');

        $tester = $this->command();
        self::assertSame(Command::SUCCESS, $tester->execute(['--older-than' => '90d', '--dry-run' => true]));
        self::assertStringContainsString('2 processed_message markers', $tester->getDisplay());
        self::assertSame(['00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', '00000000-0000-7000-8000-000000000003', '00000000-0000-7000-8000-000000000004'], $this->remainingIds());

        self::assertSame(Command::SUCCESS, $tester->execute([]));
        self::assertStringContainsString('Deleted 2 processed_message markers', $tester->getDisplay());
        self::assertSame(['00000000-0000-7000-8000-000000000003', '00000000-0000-7000-8000-000000000004'], $this->remainingIds());
    }

    public function testRejectsInvalidRetention(): void
    {
        self::assertSame(Command::INVALID, $this->command()->execute(['--older-than' => '90 days']));
    }

    private function command(): CommandTester
    {
        $application = new Application(static::$kernel);

        return new CommandTester($application->find('app:purge-processed-messages'));
    }

    private function insertMarker(string $id, string $age): void
    {
        $this->em()->getConnection()->insert('processed_message', [
            'message_id' => $id,
            'message_type' => 'ResourceShared',
            'processed_at' => (new \DateTimeImmutable($age))->format('Y-m-d H:i:s'),
        ]);
    }

    /** @return list<string> */
    private function remainingIds(): array
    {
        /** @var list<string> $ids */
        $ids = $this->em()->getConnection()->fetchFirstColumn('SELECT message_id FROM processed_message ORDER BY message_id');

        return $ids;
    }
}
