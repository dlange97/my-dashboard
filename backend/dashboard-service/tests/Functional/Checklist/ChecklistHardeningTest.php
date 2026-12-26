<?php

declare(strict_types=1);

namespace App\Tests\Functional\Checklist;

use App\Checklist\ChangeFeed;
use App\Checklist\ChecklistRateLimiter;
use App\Checklist\CursorCodec;
use App\Checklist\OpHandler;
use App\Command\ChecklistPurgeCommand;
use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Component\Console\Tester\CommandTester;

/**
 * C-backend-fix: findings of the security review 2026-12-24 (C-SEC-02, C-SEC-03, L1–L4, L6). Each test reproduces the
 * finding first.
 */
final class ChecklistHardeningTest extends ChecklistTestCase
{
    // ── C-SEC-02: bounded log scan, replay of an old cursor ─────────

    public function testALogPageScansAtMostTheBudgetAndMovesTheCursorOnAnEmptyPage(): void
    {
        $this->createTemplate();
        $reader = $this->token('user-b');
        $cursor = $this->headCursor($reader);
        $start = $this->seqOf($cursor, 'user-b');
        $this->fillLog(ChangeFeed::SCAN_BUDGET + 1000);

        $first = $this->changes($reader, $cursor);
        self::assertSame([], $first['changes'], 'nothing of a foreign template');
        self::assertTrue($first['hasMore']);
        self::assertSame($start + ChangeFeed::SCAN_BUDGET, $this->seqOf((string) $first['cursor'], 'user-b'), 'the cursor moves past the scanned rows');

        $second = $this->changes($reader, (string) $first['cursor']);
        self::assertFalse($second['hasMore']);
        self::assertSame($start + ChangeFeed::SCAN_BUDGET + 1000, $this->seqOf((string) $second['cursor'], 'user-b'));
    }

    public function testACursorTooFarBehindTheHeadRequiresAReset(): void
    {
        $this->createTemplate();
        $reader = $this->token('user-b');
        $cursor = $this->headCursor($reader);
        $this->db()->executeStatement('UPDATE checklist_change_counter SET last_seq = last_seq + ? WHERE instance_id = ?', [ChangeFeed::MAX_REPLAY_LAG + 1, self::INSTANCE_A]);

        $page = $this->changes($reader, $cursor);

        self::assertTrue($page['resetRequired'] ?? false);
        self::assertSame([], $page['changes']);
    }

    public function testReplayingALaggingCursorIsRateLimited(): void
    {
        $this->createTemplate();
        $reader = $this->token('user-b');
        $cursor = $this->headCursor($reader);
        $this->fillLog(ChangeFeed::SCAN_BUDGET + 1);

        // 29 catch-up reads already spent (the limit is 30 per 10 minutes); the 30th is a real read.
        $this->limiter()->consume(ChecklistRateLimiter::CATCH_UP, 'user-b', self::INSTANCE_A, 29);
        self::assertTrue($this->changes($reader, $cursor)['hasMore']);
        $this->client->request('GET', '/dashboard/checklists/changes?cursor=' . $cursor, server: [
            'HTTP_AUTHORIZATION' => 'Bearer ' . $reader, 'HTTP_X_INSTANCE_ID' => self::INSTANCE_A, 'HTTP_X_CLIENT_VERSION' => '1.0.0',
        ]);
        $limited = $this->client->getResponse();
        self::assertSame(429, $limited->getStatusCode());
        self::assertSame('rate_limited', $this->json($limited)['code']);

        // Sync still applies the operations; only the catch-up waits (cursor unchanged, hasMore).
        $fixture = $this->createTemplate('user-b');
        $sync = $this->syncRaw($reader, [$this->op('template.update', $fixture['template'], ['title' => 'Renamed'], ['title' => 'Packing'])], $cursor);
        self::assertSame(200, $sync->getStatusCode(), (string) $sync->getContent());
        $body = $this->json($sync);
        self::assertSame('applied', $body['results'][0]['status']);
        self::assertSame([], $body['changes']);
        self::assertTrue($body['hasMore']);
        self::assertSame($this->seqOf($cursor, 'user-b'), $this->seqOf((string) $body['cursor'], 'user-b'));
    }

    // ── C-SEC-03: run events and operation budget ────────────────────

    public function testANoopStateChangeWritesNoEvent(): void
    {
        $run = $this->startRun($this->createTemplate());
        $item = $run['runItems'][0];
        self::assertSame('applied', $this->apply($this->token(), $this->op('run_item.set_state', $item, ['state' => 'checked'], ['state' => 'unchecked']))['status']);
        $events = $this->eventCount($run['run']);

        for ($i = 0; $i < 3; ++$i) {
            self::assertSame('noop', $this->apply($this->token(), $this->op('run_item.set_state', $item, ['state' => 'checked'], ['state' => 'unchecked']))['status']);
        }

        self::assertSame($events, $this->eventCount($run['run']));
    }

    public function testARunHasAQuotaOfEventsButCanStillBeCompleted(): void
    {
        $run = $this->startRun($this->createTemplate());
        $this->db()->executeStatement('UPDATE checklist_run SET event_count = ? WHERE id = ?', [OpHandler::MAX_RUN_EVENTS, $run['run']]);

        $result = $this->apply($this->token(), $this->op('run_item.set_state', $run['runItems'][0], ['state' => 'checked'], ['state' => 'unchecked']));
        self::assertSame('rejected', $result['status']);
        self::assertSame('limit_exceeded', $result['code']);
        self::assertSame('runEvents', $result['limit']);
        self::assertSame('unchecked', $this->db()->fetchOne('SELECT state FROM checklist_run_item WHERE id = ?', [$run['runItems'][0]]));

        self::assertSame('applied', $this->apply($this->token(), $this->op('run.complete', $run['run'], [], ['status' => 'in_progress']))['status']);
        $reopen = $this->apply($this->token(), $this->op('run.reopen', $run['run'], [], ['status' => 'completed']));
        self::assertSame('limit_exceeded', $reopen['code'] ?? null, 'reopen is not exempt (no complete/reopen flood)');
    }

    public function testEveryRecordedEventIsCounted(): void
    {
        $run = $this->startRun($this->createTemplate());
        $this->apply($this->token(), $this->op('run_item.set_state', $run['runItems'][0], ['state' => 'checked'], ['state' => 'unchecked']));

        self::assertSame(
            $this->eventCount($run['run']),
            (int) $this->db()->fetchOne('SELECT event_count FROM checklist_run WHERE id = ?', [$run['run']]),
        );
    }

    public function testTheSyncLimiterCountsOperationsNotRequests(): void
    {
        $token = $this->token();
        $cursor = $this->headCursor($token);
        $batch = fn(): array => array_map(fn(): array => $this->op('template.share', self::id()), range(1, 200));

        // 800 of the burst of 1000 operations already spent: one more batch of 200 fits, the next does not.
        $this->limiter()->consume(ChecklistRateLimiter::SYNC_OPS, 'user-a', self::INSTANCE_A, ChecklistRateLimiter::SYNC_OPS_BURST - 200);
        self::assertSame(200, $this->syncRaw($token, $batch(), $cursor)->getStatusCode());
        $limited = $this->syncRaw($token, $batch(), $cursor);

        self::assertSame(429, $limited->getStatusCode());
        self::assertSame('rate_limited', $this->json($limited)['code']);
        self::assertTrue($limited->headers->has('Retry-After'));
    }

    // ── L1–L4, L6 ─────────────────────────────────────────────────────

    public function testARecipientGetsNoContentOfATrashedTemplate(): void
    {
        $fixture = $this->createTemplate(title: 'Sentinel title');
        self::assertSame(200, $this->share($fixture['template'], 'user-b')->getStatusCode());
        self::assertSame('applied', $this->apply($this->token(), $this->op('template.delete', $fixture['template']))['status']);

        $result = $this->apply($this->token('user-b'), $this->op('item.update', $fixture['items'][0], ['text' => 'X'], ['text' => 'Item 0']));

        self::assertSame('rejected', $result['status']);
        self::assertArrayNotHasKey('current', $result);
        self::assertStringNotContainsString('Sentinel', (string) $this->client->getResponse()->getContent());
    }

    public function testTheOwnerCanRevokeAShareOfATrashedTemplate(): void
    {
        $fixture = $this->createTemplate();
        self::assertSame(200, $this->share($fixture['template'], 'user-b')->getStatusCode());
        $run = $this->startRun($fixture);
        $readerCursor = $this->headCursor($this->token('user-b'));
        self::assertSame('applied', $this->apply($this->token(), $this->op('template.delete', $fixture['template']))['status']);

        self::assertSame(200, $this->unshare($fixture['template'], 'user-b')->getStatusCode());

        self::assertSame(404, $this->api('GET', '/dashboard/checklists/runs/' . $run['run'], $this->token('user-b'))->getStatusCode());
        self::assertContains('access_revoked:template:' . $fixture['template'], self::keys($this->drain($this->token('user-b'), $readerCursor)['changes']));
    }

    public function testAClientSnapshotKeepsTheVersionTheClientSawAndRefusesAFutureOne(): void
    {
        $fixture = $this->createTemplate();
        $items = [['id' => self::id(), 'sourceItemId' => $fixture['items'][1], 'text' => 'Old text', 'position' => 'a000']];
        $start = fn(int $version): array => $this->apply($this->token(), $this->op('run.start', self::id(), [
            'templateId' => $fixture['template'], 'templateVersionAtStart' => $version, 'items' => [['id' => self::id()] + $items[0]],
        ]));

        $future = $start($this->templateVersion($fixture['template']) + 998);
        self::assertSame('validation_failed', $future['code'] ?? null);
        self::assertSame('payload.templateVersionAtStart', $future['violations'][0]['propertyPath'] ?? null);

        self::assertSame('applied', $this->apply($this->token(), $this->op('template.update', $fixture['template'], ['title' => 'New'], ['title' => 'Packing']))['status']);
        $seen = $this->templateVersion($fixture['template']) - 1;
        $runId = self::id();
        $result = $this->apply($this->token(), $this->op('run.start', $runId, [
            'templateId' => $fixture['template'], 'templateVersionAtStart' => $seen, 'items' => $items,
        ]));
        self::assertSame('applied', $result['status'], json_encode($result, JSON_THROW_ON_ERROR));
        $row = $this->db()->fetchAssociative('SELECT snapshot_source, template_version_at_start FROM checklist_run WHERE id = ?', [$runId]);
        self::assertSame('client', $row['snapshot_source'] ?? null);
        self::assertSame($seen, (int) ($row['template_version_at_start'] ?? 0));
    }

    public function testAConflictingIdDoesNotPoisonTheLaterOperationsOfTheBatch(): void
    {
        $fixture = $this->createTemplate();
        $token = $this->token();
        $results = $this->sync($token, [
            $this->op('template.create', $fixture['template'], ['title' => 'Duplicate', 'sections' => [], 'items' => []]),
            $this->op('template.update', $fixture['template'], ['title' => 'Renamed'], ['title' => 'Packing']),
        ])['results'];

        self::assertSame('conflict_id', $results[0]['code'] ?? null);
        self::assertSame('applied', $results[1]['status'], json_encode($results[1], JSON_THROW_ON_ERROR));
    }

    public function testADependencyFailureIsNotStoredSoARetryIsProcessedAgain(): void
    {
        $token = $this->token();
        $template = self::id();
        $create = $this->op('template.create', $template, ['title' => '', 'sections' => [], 'items' => []]);
        $child = $this->op('section.create', self::id(), ['templateId' => $template, 'title' => 'S', 'position' => 'a']);
        $results = $this->sync($token, [$create, $child])['results'];
        self::assertSame('validation_failed', $results[0]['code'] ?? null);
        self::assertSame('dependency_failed', $results[1]['code'] ?? null);

        $retry = $this->sync($token, [$child])['results'][0];
        self::assertNotSame('dependency_failed', $retry['code'] ?? null, 'not a stored verdict');
        self::assertSame(0, (int) $this->db()->fetchOne('SELECT COUNT(*) FROM checklist_sync_op WHERE op_id = ? AND code = ?', [$child['opId'], 'dependency_failed']));
    }

    public function testAnOperationIdOfAnotherUserIsProcessedAfreshWithoutItsResult(): void
    {
        $fixture = $this->createTemplate();
        $op = $this->op('template.update', $fixture['template'], ['title' => 'By A'], ['title' => 'Packing']);
        self::assertSame('applied', $this->apply($this->token(), $op)['status']);

        $sameContent = $this->apply($this->token('user-b'), $op);
        self::assertSame('rejected', $sameContent['status'], 'B has no access: not the stored applied of A');
        self::assertSame('not_found', $sameContent['code'] ?? null);

        // user-c has no record of this opId: other content is not "reused" (no oracle for the opId of another user).
        $otherContent = $this->op('template.update', $fixture['template'], ['title' => 'By C'], ['title' => 'By A']);
        $otherContent['opId'] = $op['opId'];
        $other = $this->apply($this->token('user-c'), $otherContent);
        self::assertSame('not_found', $other['code'] ?? null);
    }

    /** C-SEC-L7: the log and the idempotency rows go in batches; the horizon moves before the rows are deleted. */
    public function testPurgeDeletesALongLogInBatches(): void
    {
        $this->createTemplate();
        $this->fillLog(ChecklistPurgeCommand::BATCH * 2 + 10);
        $this->db()->executeStatement("UPDATE checklist_change SET created_at = '2020-01-01 00:00:00' WHERE instance_id = ?", [self::INSTANCE_A]);
        $this->db()->executeStatement("UPDATE checklist_sync_op SET created_at = '2020-01-01 00:00:00' WHERE instance_id = ?", [self::INSTANCE_A]);
        $head = (int) $this->db()->fetchOne('SELECT last_seq FROM checklist_change_counter WHERE instance_id = ?', [self::INSTANCE_A]);

        $tester = new CommandTester((new Application(static::$kernel))->find('app:checklists:purge'));
        self::assertSame(0, $tester->execute([]));

        self::assertSame(0, (int) $this->db()->fetchOne('SELECT COUNT(*) FROM checklist_change WHERE instance_id = ?', [self::INSTANCE_A]));
        self::assertSame(0, (int) $this->db()->fetchOne('SELECT COUNT(*) FROM checklist_sync_op WHERE instance_id = ?', [self::INSTANCE_A]));
        self::assertSame($head, (int) $this->db()->fetchOne('SELECT purged_through_seq FROM checklist_change_counter WHERE instance_id = ?', [self::INSTANCE_A]));
    }

    // ── Helpers ─────────────────────────────────────────────────────

    /** Appends $rows log rows of a template user-b cannot see (contiguous seq, as ChangeLog would). */
    private function fillLog(int $rows): void
    {
        $db = $this->db();
        $template = (string) $db->fetchOne('SELECT id FROM checklist_template WHERE instance_id = ? AND owner_user_id = ? ORDER BY id LIMIT 1', [self::INSTANCE_A, 'user-a']);
        $head = (int) $db->fetchOne('SELECT last_seq FROM checklist_change_counter WHERE instance_id = ?', [self::INSTANCE_A]);
        $db->executeStatement('SET SESSION cte_max_recursion_depth = 1000000');
        $db->executeStatement(
            "INSERT INTO checklist_change (instance_id, change_seq, kind, entity_type, entity_id, template_id, run_id, recipient_user_id, actor_user_id, created_at)
             WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?)
             SELECT ?, ? + i, 'upsert', 'template', ?, ?, NULL, NULL, 'user-a', UTC_TIMESTAMP() FROM n",
            [$rows, self::INSTANCE_A, $head, $template, $template],
        );
        $db->executeStatement('UPDATE checklist_change_counter SET last_seq = ? WHERE instance_id = ?', [$head + $rows, self::INSTANCE_A]);
    }

    private function limiter(): ChecklistRateLimiter
    {
        return static::getContainer()->get(ChecklistRateLimiter::class);
    }

    private function seqOf(string $cursor, string $userId): int
    {
        $state = static::getContainer()->get(CursorCodec::class)->decode($cursor, $userId, self::INSTANCE_A);

        return (int) ($state['s'] ?? -1);
    }

    private function eventCount(string $runId): int
    {
        return (int) $this->db()->fetchOne('SELECT COUNT(*) FROM checklist_run_event WHERE run_id = ?', [$runId]);
    }
}
