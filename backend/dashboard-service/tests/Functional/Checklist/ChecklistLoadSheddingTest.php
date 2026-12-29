<?php

declare(strict_types=1);

namespace App\Tests\Functional\Checklist;

use App\Checklist\ChecklistRateLimiter;
use App\Checklist\OpHandler;
use App\Tests\Support\AuthServiceFake;
use Symfony\Component\Lock\LockFactory;

/**
 * C-backend-fix2: findings of the second security review 2026-12-24 (N1–N4). Each test reproduces the finding first.
 */
final class ChecklistLoadSheddingTest extends ChecklistTestCase
{
    // ── N1: operation budget per user (not per instance), token bucket, one sync at a time ─────────

    public function testTheOperationBudgetIsSharedByAllInstancesOfAUser(): void
    {
        $token = $this->token('user-a', instances: [self::INSTANCE_A, self::INSTANCE_B], instanceId: self::INSTANCE_A);
        $cursor = $this->headCursor($token);
        // The whole burst spent in another instance of the same user.
        $this->limiter()->consume(ChecklistRateLimiter::SYNC_OPS, 'user-a', self::INSTANCE_B, ChecklistRateLimiter::SYNC_OPS_BURST);

        $limited = $this->syncRaw($token, $this->batch(200), $cursor);

        self::assertSame(429, $limited->getStatusCode(), (string) $limited->getContent());
        self::assertSame('rate_limited', $this->json($limited)['code']);
    }

    public function testTheOperationBudgetIsABurstOfAThousandRefilledAtTenPerSecond(): void
    {
        $token = $this->token();
        $cursor = $this->headCursor($token);
        $this->limiter()->consume(ChecklistRateLimiter::SYNC_OPS, 'user-a', self::INSTANCE_A, ChecklistRateLimiter::SYNC_OPS_BURST - 200);

        self::assertSame(200, $this->syncRaw($token, $this->batch(200), $cursor)->getStatusCode(), 'the burst is 1000 operations');
        $limited = $this->syncRaw($token, $this->batch(200), $cursor);

        self::assertSame(429, $limited->getStatusCode());
        self::assertSame('rate_limited', $this->json($limited)['code']);
        // 200 operations at 10 per second (600 per minute): about 20 s.
        $retry = (int) $limited->headers->get('Retry-After');
        self::assertGreaterThanOrEqual(15, $retry);
        self::assertLessThanOrEqual(21, $retry);
    }

    public function testASecondConcurrentSyncOfTheSameUserIsRefused(): void
    {
        AuthServiceFake::user('user-a', [self::INSTANCE_A, self::INSTANCE_B]);
        $token = $this->token();
        $cursor = $this->headCursor($token);
        $other = $this->token('user-a', instances: [self::INSTANCE_B]);
        $otherCursor = $this->headCursor($other, self::INSTANCE_B);
        $held = $this->locks()->createLock('checklist-sync:user-a');
        self::assertTrue($held->acquire());
        $this->limiter()->consume(ChecklistRateLimiter::SYNC_OPS, 'user-a', self::INSTANCE_A, ChecklistRateLimiter::SYNC_OPS_BURST - 200);

        try {
            $refused = $this->syncRaw($token, $this->batch(200), $cursor);
            $otherInstance = $this->syncRaw($other, [], $otherCursor, self::INSTANCE_B);
            $otherUser = $this->syncRaw($this->token('user-b'), [], $this->headCursor($this->token('user-b')));
        } finally {
            $held->release();
        }

        self::assertSame(429, $refused->getStatusCode());
        self::assertSame('sync_in_progress', $this->json($refused)['code']);
        self::assertGreaterThanOrEqual(1, (int) $refused->headers->get('Retry-After'));
        self::assertSame(429, $otherInstance->getStatusCode(), 'one sync per user, whatever the instance');
        self::assertSame('sync_in_progress', $this->json($otherInstance)['code']);
        self::assertSame(200, $otherUser->getStatusCode(), 'other users are not affected');
        // The refused request spent none of the operation budget: the last 200 operations still fit.
        self::assertSame(200, $this->syncRaw($token, $this->batch(200), $cursor)->getStatusCode());
    }

    public function testTheSyncLockIsReleasedAfterAFailedRequest(): void
    {
        $token = $this->token();
        $cursor = $this->headCursor($token);
        $this->client->request('POST', '/dashboard/checklists/sync', server: [
            'HTTP_AUTHORIZATION' => 'Bearer ' . $token, 'HTTP_X_INSTANCE_ID' => self::INSTANCE_A,
            'HTTP_X_CLIENT_VERSION' => '1.0.0', 'CONTENT_TYPE' => 'application/json',
        ], content: '{"cursor": null, "ops": 1}');
        self::assertSame(422, $this->client->getResponse()->getStatusCode());

        $lock = $this->locks()->createLock('checklist-sync:user-a');
        self::assertTrue($lock->acquire(), 'the lock of a failed sync is released');
        $lock->release();
        self::assertSame(200, $this->syncRaw($token, [], $cursor)->getStatusCode());
    }

    // ── N3: run event quota per (run, user), with a ceiling for the run ─────────

    public function testTenThousandEventsOfTheRunNoLongerBlockTheOtherParticipants(): void
    {
        [$run, $item] = $this->sharedRun();
        // The former shared quota (10000), spent by one participant.
        $this->db()->executeStatement('UPDATE checklist_run SET event_count = 10000 WHERE id = ?', [$run]);

        $result = $this->apply($this->token('user-a'), $this->op('run_item.set_state', $item, ['state' => 'checked'], ['state' => 'unchecked']));

        self::assertSame('applied', $result['status'], json_encode($result, JSON_THROW_ON_ERROR));
    }

    public function testOneParticipantCannotSpendTheEventQuotaOfTheOthers(): void
    {
        [$run, $item] = $this->sharedRun();
        // user-b has spent their own quota on the shared run.
        $this->setUserEvents($run, 'user-b', OpHandler::MAX_RUN_EVENTS_PER_USER);
        $this->db()->executeStatement('UPDATE checklist_run SET event_count = event_count + ? WHERE id = ?', [OpHandler::MAX_RUN_EVENTS_PER_USER, $run]);

        $byB = $this->apply($this->token('user-b'), $this->op('run_item.set_state', $item, ['state' => 'checked'], ['state' => 'unchecked']));
        self::assertSame('limit_exceeded', $byB['code'] ?? null);
        self::assertSame('runEvents', $byB['limit'] ?? null);

        $byA = $this->apply($this->token('user-a'), $this->op('run_item.set_state', $item, ['state' => 'checked'], ['state' => 'unchecked']));
        self::assertSame('applied', $byA['status'], json_encode($byA, JSON_THROW_ON_ERROR));
        self::assertSame(2, $this->userEvents($run, 'user-a'), 'run.start + set_state of user-a');
        self::assertSame(OpHandler::MAX_RUN_EVENTS_PER_USER, $this->userEvents($run, 'user-b'), 'a refused event is not counted');
    }

    public function testTheRunStillHasACeilingForAllParticipants(): void
    {
        [$run, $item] = $this->sharedRun();
        $this->db()->executeStatement('UPDATE checklist_run SET event_count = ? WHERE id = ?', [OpHandler::MAX_RUN_EVENTS, $run]);

        $result = $this->apply($this->token('user-b'), $this->op('run_item.set_state', $item, ['state' => 'checked'], ['state' => 'unchecked']));

        self::assertSame('limit_exceeded', $result['code'] ?? null);
        self::assertSame(1, $this->userEvents($run, 'user-a'), 'only the start');
        self::assertSame(0, $this->userEvents($run, 'user-b'));
    }

    public function testCompletionIsExemptFromThePerUserQuota(): void
    {
        [$run] = $this->sharedRun();
        $this->setUserEvents($run, 'user-b', OpHandler::MAX_RUN_EVENTS_PER_USER);

        self::assertSame('applied', $this->apply($this->token('user-b'), $this->op('run.complete', $run, [], ['status' => 'in_progress']))['status']);
        $reopen = $this->apply($this->token('user-b'), $this->op('run.reopen', $run, [], ['status' => 'completed']));
        self::assertSame('limit_exceeded', $reopen['code'] ?? null);
    }

    // ── N2/N4: daily quota of operations per user ─────────

    public function testADailyQuotaOfOperationsLimitsTheGrowthOfTheLog(): void
    {
        $token = $this->token('user-a', instances: [self::INSTANCE_A, self::INSTANCE_B], instanceId: self::INSTANCE_A);
        $cursor = $this->headCursor($token);
        $this->limiter()->consume(ChecklistRateLimiter::SYNC_OPS_DAILY, 'user-a', self::INSTANCE_B, ChecklistRateLimiter::SYNC_OPS_DAILY_LIMIT - 100);

        self::assertSame(200, $this->syncRaw($token, $this->batch(100), $cursor)->getStatusCode());
        $limited = $this->syncRaw($token, $this->batch(1), $cursor);

        self::assertSame(429, $limited->getStatusCode());
        self::assertSame('rate_limited', $this->json($limited)['code']);
        self::assertGreaterThan(60, (int) $limited->headers->get('Retry-After'), 'the window is a day');
    }

    // ── Helpers ─────────────────────────────────────────────────────

    /** @return list<array<string, mixed>> operations rejected cheaply (unsupported type): the budget, not the work, is under test */
    private function batch(int $size): array
    {
        return array_map(fn(): array => $this->op('template.share', self::id()), range(1, $size));
    }

    /** @return array{0: string, 1: string} a run of user-a on a template shared with user-b, and its first item */
    private function sharedRun(): array
    {
        $fixture = $this->createTemplate();
        $run = $this->startRun($fixture);
        AuthServiceFake::user('user-b', [self::INSTANCE_A]);
        self::assertSame(200, $this->share($fixture['template'], 'user-b')->getStatusCode());

        return [$run['run'], $run['runItems'][0]];
    }

    private function setUserEvents(string $runId, string $userId, int $count): void
    {
        $this->db()->executeStatement(
            'INSERT INTO checklist_run_user_quota (instance_id, run_id, user_id, event_count) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE event_count = VALUES(event_count)',
            [self::INSTANCE_A, $runId, $userId, $count],
        );
    }

    private function userEvents(string $runId, string $userId): int
    {
        return (int) $this->db()->fetchOne('SELECT event_count FROM checklist_run_user_quota WHERE run_id = ? AND user_id = ?', [$runId, $userId]);
    }

    private function limiter(): ChecklistRateLimiter
    {
        return static::getContainer()->get(ChecklistRateLimiter::class);
    }

    private function locks(): LockFactory
    {
        return static::getContainer()->get(LockFactory::class);
    }
}
