<?php

declare(strict_types=1);

namespace App\Tests\Functional\Checklist;

use App\Checklist\ChangeLog;
use App\Checklist\ChecklistStore;
use App\Tests\Support\AuthServiceFake;
use Doctrine\DBAL\DriverManager;
use Doctrine\DBAL\Exception\LockWaitTimeoutException;
use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Component\Console\Tester\CommandTester;

/** Change sequence without gaps (SR-C13), purge and retention (SR-C17), instance scope of SQL (SR-C4), logs without content (SR-C25). */
final class ChecklistIntegrityTest extends ChecklistTestCase
{
    public function testASecondWriterWaitsForTheFirstSoReadersNeverSkipASequenceNumber(): void
    {
        $this->createTemplate();
        $first = $this->db();
        $second = DriverManager::getConnection($first->getParams());
        $second->executeStatement('SET SESSION innodb_lock_wait_timeout = 1');
        $now = ChecklistStore::now();
        $start = (new ChangeLog($first))->lastSeq(self::INSTANCE_A);

        $first->beginTransaction();
        (new ChangeLog($first))->append(self::INSTANCE_A, [['kind' => 'upsert', 'entityType' => 'template', 'entityId' => self::id()]], 'user-a', $now);

        // The slower transaction holds seq N: nobody else can take N+1 and commit before it.
        $second->beginTransaction();
        try {
            (new ChangeLog($second))->append(self::INSTANCE_A, [['kind' => 'upsert', 'entityType' => 'template', 'entityId' => self::id()]], 'user-b', $now);
            self::fail('The second writer must wait for the counter lock.');
        } catch (LockWaitTimeoutException) {
            $second->rollBack();
        }
        self::assertSame($start, (int) $second->fetchOne('SELECT COALESCE(MAX(change_seq), 0) FROM checklist_change WHERE instance_id = ?', [self::INSTANCE_A]));

        $first->commit();
        $second->beginTransaction();
        (new ChangeLog($second))->append(self::INSTANCE_A, [['kind' => 'upsert', 'entityType' => 'template', 'entityId' => self::id()]], 'user-b', $now);
        $second->commit();
        $seqs = array_map('intval', $first->fetchFirstColumn('SELECT change_seq FROM checklist_change WHERE instance_id = ? ORDER BY change_seq', [self::INSTANCE_A]));
        self::assertSame(range(1, count($seqs)), $seqs);
        $second->close();
    }

    public function testPurgeKeepsRunsOfAPurgedTemplateForItsParticipants(): void
    {
        $fixture = $this->createTemplate();
        $run = $this->startRun($fixture);
        AuthServiceFake::user('user-b', [self::INSTANCE_A]);
        self::assertSame(200, $this->share($fixture['template'], 'user-b')->getStatusCode());
        $cursorB = $this->drain($this->token('user-b'))['cursor'];
        $trashedRun = $this->startRun($fixture);
        $this->apply($this->token(), $this->op('run.delete', $trashedRun['run']));
        $this->apply($this->token(), $this->op('template.delete', $fixture['template']));
        $other = $this->createTemplate('user-z', instance: self::INSTANCE_B);
        $this->apply($this->token('user-z', instances: [self::INSTANCE_B]), $this->op('template.delete', $other['template'], [], null, self::INSTANCE_B), self::INSTANCE_B);
        $this->db()->executeStatement("UPDATE checklist_template SET deleted_at = '2020-01-01 00:00:00' WHERE id = ?", [$fixture['template']]);
        $this->db()->executeStatement("UPDATE checklist_run SET deleted_at = '2020-01-01 00:00:00' WHERE id = ?", [$trashedRun['run']]);

        $tester = new CommandTester((new Application(static::$kernel))->find('app:checklists:purge'));
        self::assertSame(0, $tester->execute([]));

        self::assertFalse($this->db()->fetchOne('SELECT 1 FROM checklist_template WHERE id = ?', [$fixture['template']]));
        self::assertFalse($this->db()->fetchOne('SELECT 1 FROM checklist_run WHERE id = ?', [$trashedRun['run']]));
        self::assertSame('1', (string) $this->db()->fetchOne('SELECT 1 FROM checklist_template WHERE id = ?', [$other['template']]), 'Recent trash of another instance stays.');
        $kept = $this->db()->fetchAssociative('SELECT template_id, frozen_participants FROM checklist_run WHERE id = ?', [$run['run']]);
        self::assertNull($kept['template_id']);
        self::assertEqualsCanonicalizing(['user-a', 'user-b'], json_decode((string) $kept['frozen_participants'], true));

        // The recipient drops the template and gets the run again under its own root.
        $feed = $this->drain($this->token('user-b'), $cursorB)['changes'];
        $revoked = array_values(array_filter($feed, static fn(array $c): bool => $c['kind'] === 'access_revoked'));
        self::assertSame(['reason' => 'purged'], $revoked[0]['data']);
        $runs = array_values(array_filter($feed, static fn(array $c): bool => $c['kind'] === 'upsert' && $c['entityType'] === 'run'));
        self::assertSame($run['run'], end($runs)['rootId']);
        self::assertSame(200, $this->api('GET', '/dashboard/checklists/runs/' . $run['run'], $this->token('user-b'))->getStatusCode());
        self::assertSame(404, $this->api('GET', '/dashboard/checklists/runs/' . $run['run'], $this->token('user-c'))->getStatusCode());
    }

    public function testRetentionMovesThePurgedHorizon(): void
    {
        $this->createTemplate();
        $old = $this->changes($this->token())['cursor'];
        $this->createTemplate(); // rows after the cursor, older than the retention: the cursor falls below the horizon
        $this->db()->executeStatement("UPDATE checklist_change SET created_at = '2020-01-01 00:00:00'");
        $this->db()->executeStatement("UPDATE checklist_sync_op SET created_at = '2020-01-01 00:00:00'");
        $this->createTemplate('user-b', instance: self::INSTANCE_B);

        $tester = new CommandTester((new Application(static::$kernel))->find('app:checklists:purge'));
        self::assertSame(1, $tester->execute(['--retention-days' => '5']), 'Shorter than 30 days offline is refused.');
        self::assertSame(0, $tester->execute([]));

        self::assertSame(0, (int) $this->db()->fetchOne('SELECT COUNT(*) FROM checklist_sync_op WHERE instance_id = ?', [self::INSTANCE_A]));
        self::assertGreaterThan(0, (int) $this->db()->fetchOne('SELECT COUNT(*) FROM checklist_sync_op WHERE instance_id = ?', [self::INSTANCE_B]));
        self::assertGreaterThan(0, (int) $this->db()->fetchOne('SELECT purged_through_seq FROM checklist_change_counter WHERE instance_id = ?', [self::INSTANCE_A]));
        self::assertSame(0, (int) $this->db()->fetchOne('SELECT purged_through_seq FROM checklist_change_counter WHERE instance_id = ?', [self::INSTANCE_B]));
        self::assertTrue($this->changes($this->token(), $old)['resetRequired']);
    }

    /** SR-C4: every SQL statement of the module names the instance (the Doctrine filter does not cover DBAL). */
    public function testEverySqlStatementOfTheModuleIsScopedToTheInstance(): void
    {
        $files = array_merge(glob(__DIR__ . '/../../../src/Checklist/*.php') ?: [], [__DIR__ . '/../../../src/Command/ChecklistPurgeCommand.php']);
        $allowed = ['SELECT instance_id FROM checklist_change_counter ORDER BY instance_id'];
        $checked = 0;
        foreach ($files as $file) {
            $code = (string) file_get_contents($file);
            preg_match_all('/([\'"])((?:SELECT|UPDATE|DELETE|INSERT)\b.*?)\1/s', $code, $matches);
            foreach ($matches[2] as $sql) {
                if (!str_contains($sql, 'checklist_') || in_array($sql, $allowed, true)) {
                    continue;
                }
                ++$checked;
                self::assertMatchesRegularExpression('/instance_id/', $sql, basename($file) . ': ' . $sql);
            }
        }
        self::assertGreaterThan(40, $checked);
    }

    /** SR-C25: titles, texts and expected values never reach the logs, also when operations fail. */
    public function testNoContentInLogs(): void
    {
        $sentinel = 'LOGSENTINEL-' . bin2hex(random_bytes(4));
        $log = static::$kernel->getLogDir() . '/test.log';
        $offset = is_file($log) ? (int) filesize($log) : 0;

        $fixture = $this->createTemplate(title: $sentinel);
        $token = $this->token();
        $this->sync($token, [
            $this->op('item.update', $fixture['items'][0], ['text' => $sentinel . '-x'], ['text' => 'wrong ' . $sentinel]),
            $this->op('item.update', $fixture['items'][0], ['text' => str_repeat($sentinel, 50)], ['text' => 'Item 0']),
            $this->op('template.create', $fixture['template'], ['title' => $sentinel]),
            $this->op('unknown.' . $sentinel, self::id(), ['title' => $sentinel]),
        ]);
        $this->apply($this->token('user-c', ['checklists.view']), $this->op('item.update', $fixture['items'][0], ['text' => $sentinel], ['text' => 'Item 0']));
        $this->syncRaw($token, [$this->op('template.create', self::id(), ['title' => $sentinel])], 'bad-cursor-' . $sentinel);

        $written = is_file($log) ? (string) file_get_contents($log, false, null, $offset) : '';
        self::assertStringNotContainsString($sentinel, $written);
        self::assertSame(0, (int) $this->db()->fetchOne('SELECT COUNT(*) FROM rate_limit_log WHERE path LIKE ? OR user_agent LIKE ?', ['%' . $sentinel . '%', '%' . $sentinel . '%']));
    }
}
