<?php

declare(strict_types=1);

namespace App\Tests\Functional;

use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Component\Console\Tester\CommandTester;

/**
 * K4: app:export-user-instances and app:purge-refresh-tokens.
 */
final class UserInstanceExportCommandTest extends AuthWebTestCase
{
    public function testExportMapsUsersAndReportsSkipped(): void
    {
        $a = $this->createInstance('alpha');
        $b = $this->createInstance('beta');
        $primary   = $this->createUser('primary@example.com', [$a, $b], primaryInstanceId: (string) $b->getId());
        $single    = $this->createUser('single@example.com', [$a]);
        $ambiguous = $this->createUser('ambiguous@example.com', [$a, $b]);
        $none      = $this->createUser('none@example.com');

        $file   = sys_get_temp_dir() . '/user-instances-' . bin2hex(random_bytes(4)) . '.json';
        $tester = new CommandTester((new Application(static::$kernel))->find('app:export-user-instances'));

        self::assertSame(0, $tester->execute(['--output' => $file]));
        $data = json_decode((string) file_get_contents($file), true, 512, JSON_THROW_ON_ERROR);
        unlink($file);

        self::assertSame($b->getId(), $data['users'][$primary->getId()]);
        self::assertSame($a->getId(), $data['users'][$single->getId()]);
        self::assertArrayNotHasKey((string) $ambiguous->getId(), $data['users']);
        self::assertEqualsCanonicalizing(
            [
                ['userId' => $ambiguous->getId(), 'reason' => 'ambiguous'],
                ['userId' => $none->getId(), 'reason' => 'no_instance'],
            ],
            $data['skipped'],
        );
    }

    public function testExportToStdout(): void
    {
        $this->createUser('single@example.com', [$this->createInstance('alpha')]);
        $tester = new CommandTester((new Application(static::$kernel))->find('app:export-user-instances'));

        self::assertSame(0, $tester->execute([]));
        self::assertCount(1, json_decode($tester->getDisplay(), true, 512, JSON_THROW_ON_ERROR)['users']);
    }

    public function testPurgeRemovesExpiredTokens(): void
    {
        $this->createUser('mobile@example.com', [$this->createInstance('alpha')]);
        $this->login('mobile@example.com', mobile: true);
        $this->login('mobile@example.com', mobile: true);
        $connection = $this->em()->getConnection();
        $connection->executeStatement('UPDATE refresh_token SET expires_at = ? WHERE id = (SELECT id FROM (SELECT MIN(id) AS id FROM refresh_token) t)', ['2000-01-01 00:00:00']);

        $tester = new CommandTester((new Application(static::$kernel))->find('app:purge-refresh-tokens'));

        self::assertSame(0, $tester->execute([]));
        self::assertSame('1', (string) $connection->fetchOne('SELECT COUNT(*) FROM refresh_token'));
        self::assertSame(2, $tester->execute(['--older-than' => 'not a date']));
    }
}
