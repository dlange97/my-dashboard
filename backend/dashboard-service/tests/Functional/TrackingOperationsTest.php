<?php

declare(strict_types=1);

namespace App\Tests\Functional;

use App\Ai\AiProvider;
use App\Tests\Support\ProviderFake;
use App\Tracking\TrackingStore;
use PHPUnit\Framework\Attributes\DataProvider;
use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Component\Console\Tester\CommandTester;

/** History of checks, used limits, the scheduler after a refusal, and retention. */
final class TrackingOperationsTest extends TrackingTestCase
{
    public function testHistoryIsPagedAndNamesNobody(): void
    {
        $topicId = $this->createTopic()['id'];
        for ($i = 0; $i < 25; ++$i) {
            $this->insertRun($topicId, ['created_at' => sprintf('2026-12-01 10:%02d:00', $i), 'trigger_type' => $i === 24 ? 'scheduled' : 'manual', 'suggestions_html' => 'SUGGEST']);
        }
        $url = self::URL . '/topics/' . $topicId . '/runs';

        $page = $this->json($this->api('GET', $url, $this->user(self::MANAGE)));
        self::assertSame([20, 25, 1, 20], [count($page['items']), $page['total'], $page['page'], $page['perPage']]);
        self::assertSame(['scheduled', '2026-12-01T10:24:00+00:00'], [$page['items'][0]['trigger'], $page['items'][0]['createdAt']]);
        self::assertSame(
            ['id', 'topicId', 'status', 'errorCode', 'provider', 'attempts', 'foundCount', 'newCount', 'rejectedCount', 'costUsd', 'createdAt', 'finishedAt', 'trigger', 'startedAt'],
            array_keys($page['items'][0]),
        );
        self::assertCount(5, $this->json($this->api('GET', $url . '?page=2', $this->user(self::MANAGE)))['items']);
        $limits = $this->json($this->api('GET', $url . '?page=-1&perPage=1000', $this->user(self::MANAGE)));
        self::assertSame([1, 100], [$limits['page'], $limits['perPage']]);
    }

    public function testCodesOfKeysAreForThoseWhoManageThem(): void
    {
        $topicId = $this->createTopic()['id'];
        $runId = $this->insertRun($topicId, [
            'status' => 'failed', 'error_code' => 'SQLSTATE vendor text', 'cost_micro' => 250_000,
            'attempts' => '[{"provider":"gemini","outcome":"auth"},{"provider":"exa","outcome":"vendor text"},{"provider":"tavily","outcome":"ok"}]',
        ]);
        $read = function (array $permissions) use ($topicId, $runId): array {
            $history = $this->json($this->api('GET', self::URL . '/topics/' . $topicId . '/runs', $this->user($permissions)))['items'][0];
            $single = $this->json($this->api('GET', self::URL . '/runs/' . $runId, $this->user($permissions)));
            $last = $this->json($this->api('GET', self::URL . '/topics/' . $topicId, $this->user($permissions)))['lastRun'];
            self::assertSame([$history['attempts'], $history['errorCode']], [$single['attempts'], $single['errorCode']]);
            self::assertSame($single, $last);

            return [$history['errorCode'], array_column($history['attempts'], 'outcome'), $history['costUsd'], $single['costUsd']];
        };

        self::assertEquals(['internal_error', ['auth', 'no_result', 'ok'], 0.25, 0.25], $read(self::MANAGE));
        self::assertEquals(['internal_error', ['auth', 'no_result', 'ok'], 0.25, 0.25], $read(['tracking.view', 'integrations.manage']));
        self::assertEquals(['internal_error', ['failed', 'failed', 'ok'], null, 0], $read(['tracking.view', 'tracking.annotate']));
    }

    public function testUsedLimitsAreCountedPerInstanceAndPeriod(): void
    {
        $this->key(AiProvider::Gemini);
        $this->key(AiProvider::Tavily);
        $this->key(AiProvider::Tavily, self::INSTANCE_B);
        $store = static::getContainer()->get(TrackingStore::class);
        for ($i = 0; $i < 12; ++$i) {
            $store->consumeCall(self::INSTANCE_A, 'gemini', 100, null);
        }
        $store->consumeCall(self::INSTANCE_B, 'tavily', null, 900);
        $db = $this->em()->getConnection();
        $db->insert('tracking_provider_state', ['instance_id' => self::INSTANCE_A, 'provider' => 'tavily', 'month' => '2000-01', 'month_count' => 40, 'updated_at' => TrackingStore::now()]);
        $state = $db->fetchAllAssociative('SELECT * FROM tracking_provider_state ORDER BY instance_id, provider');

        $quota = array_column($this->meta(self::MANAGE)['providers'], 'quota', 'provider');

        self::assertSame(['used' => 12, 'limit' => 100, 'period' => 'day', 'resetsAt' => TrackingStore::atom(TrackingStore::now('tomorrow'))], $quota['gemini']);
        self::assertSame([0, 900, 'month'], [$quota['tavily']['used'], $quota['tavily']['limit'], $quota['tavily']['period']]);
        self::assertNull($quota['exa'], 'no key');
        self::assertNull($quota['openai'], 'no call limit');
        self::assertSame([], array_filter(array_column($this->meta()['providers'], 'quota')), 'SR-ZB17: not for everybody');
        self::assertSame($state, $db->fetchAllAssociative('SELECT * FROM tracking_provider_state ORDER BY instance_id, provider'), 'SR-ZB18: reading writes nothing');
        self::assertSame(0, $this->rowsIn('tracking_settings'));
    }

    public function testChecksOfTodayAreMineAndTheHouseholds(): void
    {
        $topicId = $this->createTopic()['id'];
        $this->insertRun($topicId, ['requested_by' => 'user-a']);
        $this->insertRun($topicId, ['requested_by' => 'user-n']);
        $this->insertRun($topicId, ['requested_by' => null, 'trigger_type' => 'scheduled']);
        $this->insertRun($topicId, ['requested_by' => 'user-a', 'created_at' => '2026-01-01 00:00:00']);
        $this->insertRun($topicId, ['requested_by' => 'user-a', 'instance_id' => self::INSTANCE_B]);

        $today = $this->meta()['today'];

        self::assertSame(['mine' => 1, 'mineLimit' => 10, 'household' => 3, 'householdLimit' => 30, 'resetsAt' => TrackingStore::atom(TrackingStore::now('tomorrow'))], $today);
        self::assertSame(0, $this->meta(user: 'user-z')['today']['mine']);
    }

    /** @return iterable<array{string}> */
    public static function refusals(): iterable
    {
        foreach (['tracking_disabled', 'tracking_ai_not_configured', 'tracking_budget_exceeded', 'tracking_providers_exhausted', 'tracking_rate_limited'] as $code) {
            yield $code => [$code];
        }
    }

    #[DataProvider('refusals')]
    public function testARefusedWeeklyCheckIsTriedAgainAfterADay(string $code): void
    {
        $topicId = $this->createTopic()['id'];
        $store = static::getContainer()->get(TrackingStore::class);
        if ($code !== 'tracking_ai_not_configured') {
            $this->key(AiProvider::Tavily);
        }
        match ($code) {
            'tracking_budget_exceeded' => $store->saveSettings(self::INSTANCE_A, ['tavily'], 0, ['tavily']),
            'tracking_providers_exhausted' => $store->block(self::INSTANCE_A, 'tavily', 'quota', TrackingStore::now('+20 days')),
            'tracking_rate_limited' => array_map(fn (): string => $this->insertRun('other-topic'), range(1, 30)),
            default => null,
        };
        $runs = $this->rowsIn('tracking_run');
        $this->makeDue();

        $output = $code === 'tracking_disabled' ? $this->whileDisabled($this->dispatchDue(...)) : $this->dispatchDue();

        self::assertStringContainsString($topicId . ' skipped: ' . $code, $output);
        self::assertEqualsWithDelta(time() + 86_400, $this->nextRun($topicId), 60);
        self::assertSame($runs, $this->rowsIn('tracking_run'));
        self::assertCount(0, ProviderFake::$calls);
        // At most one attempt a day.
        self::assertStringNotContainsString('skipped', $this->dispatchDue());
    }

    public function testACheckThatFailedInTheWorkerWaitsTheWholeWeek(): void
    {
        $topicId = $this->createTopic()['id'];
        $this->key(AiProvider::Tavily);
        ProviderFake::queue(self::TAVILY, 432);
        $this->makeDue();
        $this->dispatchDue();
        $this->dispatchDue();
        self::assertSame(1, $this->rowsIn('tracking_run'));

        $run = $this->execute((string) $this->em()->getConnection()->fetchOne('SELECT id FROM tracking_run'));

        self::assertSame('all_providers_exhausted', $run['errorCode']);
        self::assertEqualsWithDelta(time() + 7 * 86_400, $this->nextRun($topicId), 60);
    }

    public function testTheRetryOverwritesNothingButItsOwnTime(): void
    {
        $topicId = $this->createTopic()['id'];
        $store = static::getContainer()->get(TrackingStore::class);
        $db = $this->em()->getConnection();
        $claimed = TrackingStore::now('+7 days');
        $retry = TrackingStore::now('+24 hours');
        $this->makeDue();

        // Two schedulers at the same moment: one of them gets the topic.
        self::assertTrue($store->claimSchedule(self::INSTANCE_A, $topicId, '2000-01-01 00:00:00', $claimed));
        self::assertFalse($store->claimSchedule(self::INSTANCE_A, $topicId, '2000-01-01 00:00:00', $claimed));

        foreach (["next_run_at = '2030-01-01 00:00:00'", "paused_reason = 'repeated_failures'", "deleted_at = '2026-01-01 00:00:00'"] as $change) {
            $db->executeStatement('UPDATE tracking_topic SET next_run_at = ?, paused_reason = NULL, deleted_at = NULL', [$claimed]);
            $db->executeStatement('UPDATE tracking_topic SET ' . $change);
            $before = $db->fetchOne('SELECT next_run_at FROM tracking_topic');
            $store->retrySchedule(self::INSTANCE_A, $topicId, $claimed, $retry);
            self::assertSame($before, $db->fetchOne('SELECT next_run_at FROM tracking_topic'), $change);
        }
        $db->executeStatement('UPDATE tracking_topic SET next_run_at = ?, deleted_at = NULL', [$claimed]);
        $store->pauseTopicsOfUser('user-a');
        $store->retrySchedule(self::INSTANCE_A, $topicId, $claimed, $retry);
        self::assertNull($db->fetchOne('SELECT next_run_at FROM tracking_topic'));
        $db->executeStatement('UPDATE tracking_topic SET next_run_at = ?, paused_reason = NULL', [$claimed]);
        $store->retrySchedule(self::INSTANCE_B, $topicId, $claimed, $retry);
        self::assertSame($claimed, $db->fetchOne('SELECT next_run_at FROM tracking_topic'));
    }

    public function testRetentionKeepsAnnotatedResultsAndClearsHiddenOnes(): void
    {
        $topicId = $this->createTopic()['id'];
        $old = TrackingStore::now('-91 days');
        $noted = ['note' => 'n', 'status' => 'viewed', 'annotated_by' => 'u', 'previous_price' => 5, 'price_changed_at' => $old];
        $plain = $this->insertResult($topicId, ['last_seen_at' => $old]);
        $withNote = $this->insertResult($topicId, ['last_seen_at' => $old, 'note' => 'n']);
        $withStatus = $this->insertResult($topicId, ['last_seen_at' => $old, 'status' => 'viewed']);
        // Found every week, so last_seen_at is always fresh (SR-ZB31).
        $hiddenOld = $this->insertResult($topicId, ['state' => 'hidden', 'annotated_at' => $old, 'hidden_at' => $old] + $noted);
        $hiddenNew = $this->insertResult($topicId, ['state' => 'hidden', 'annotated_at' => $old, 'hidden_at' => TrackingStore::now('-89 days')] + $noted);
        $savedOld = $this->insertResult($topicId, ['state' => 'saved', 'last_seen_at' => $old, 'annotated_at' => $old] + $noted);

        static::getContainer()->get(TrackingStore::class)->purge();

        self::assertNull($this->row($plain));
        self::assertNotNull($this->row($withNote));
        self::assertNotNull($this->row($withStatus));
        $cleared = $this->row($hiddenOld);
        self::assertSame([null, null, null, null, null], [$cleared['note'], $cleared['status'], $cleared['annotated_by'], $cleared['previous_price'], $cleared['price_changed_at']]);
        self::assertSame('n', $this->row($hiddenNew)['note']);
        self::assertSame('n', $this->row($savedOld)['note']);
        // Points of the removed result and of the cleared one are gone.
        $left = $this->em()->getConnection()->fetchFirstColumn('SELECT result_id FROM tracking_price_point');
        self::assertEqualsCanonicalizing([$withNote, $withStatus, $hiddenNew, $savedOld], $left);
    }

    public function testRetentionOfAHiddenResultCountsFromHiding(): void
    {
        $topicId = $this->createTopic()['id'];
        $store = static::getContainer()->get(TrackingStore::class);
        $db = $this->em()->getConnection();
        $old = TrackingStore::now('-120 days');
        $id = $this->insertResult($topicId, ['state' => 'saved', 'note' => 'n', 'status' => 'viewed', 'annotated_at' => $old, 'last_seen_at' => $old]);

        $store->setResultState(self::INSTANCE_A, $id, 'hidden');
        $store->purge();
        $store->setResultState(self::INSTANCE_A, $id, 'saved');
        $row = $this->row($id);
        self::assertSame(['n', 'viewed', 'A', null], [$row['note'], $row['status'], $row['title'], $row['hidden_at']]);
        self::assertSame(1, $this->rowsIn('tracking_price_point'));

        // Hiding it again does not restart the clock.
        $hidden = TrackingStore::now('-91 days');
        $db->executeStatement("UPDATE tracking_result SET state = 'hidden', hidden_at = ?, last_seen_at = ?", [$hidden, TrackingStore::now()]);
        $store->setResultState(self::INSTANCE_A, $id, 'hidden');
        self::assertSame($hidden, $this->row($id)['hidden_at']);
        $store->purge();
        self::assertSame([null, null], [$this->row($id)['note'], $this->row($id)['status']]);
        self::assertSame(0, $this->rowsIn('tracking_price_point'));
    }

    public function testOnlyManagersLearnWhyAKeyIsNotReady(): void
    {
        foreach ([AiProvider::Gemini, AiProvider::Tavily] as $provider) {
            $this->key($provider);
        }
        $store = static::getContainer()->get(TrackingStore::class);
        $store->block(self::INSTANCE_A, 'tavily', 'auth', TrackingStore::now('+20 days'));
        $byName = fn (array $permissions): array => array_column($this->meta($permissions)['providers'], null, 'provider');

        $manager = $byName(self::MANAGE)['tavily'];
        self::assertSame(['blocked', 'auth'], [$manager['state'], $manager['reason']]);
        self::assertNotNull($manager['retryAt']);

        $this->em()->getConnection()->executeStatement("UPDATE ai_integration SET enabled = 0 WHERE provider = 'gemini'");
        $viewer = $byName(self::VIEW);
        foreach (['gemini', 'tavily'] as $name) {
            self::assertSame(['blocked', null, null], [$viewer[$name]['state'], $viewer[$name]['reason'], $viewer[$name]['retryAt']], $name);
        }
        self::assertSame('no_key', $viewer['exa']['state']);
    }

    public function testDeletedTopicsAndInstancesLeaveNoPrices(): void
    {
        $topicId = $this->createTopic()['id'];
        $store = static::getContainer()->get(TrackingStore::class);
        $this->insertResult($topicId, ['state' => 'saved']);
        $this->em()->getConnection()->executeStatement('UPDATE tracking_topic SET deleted_at = ?', [TrackingStore::now('-31 days')]);
        $store->purge();
        self::assertSame([0, 0, 0], [$this->rowsIn('tracking_topic'), $this->rowsIn('tracking_result'), $this->rowsIn('tracking_price_point')]);

        $this->insertResult('t', ['state' => 'saved']);
        $this->insertResult('t', ['state' => 'saved', 'instance_id' => self::INSTANCE_B]);
        $store->cancelRunsOfInstance(self::INSTANCE_A);
        self::assertSame([self::INSTANCE_B], $this->em()->getConnection()->fetchFirstColumn('SELECT instance_id FROM tracking_price_point'));
    }

    private function dispatchDue(): string
    {
        $tester = new CommandTester((new Application(static::$kernel))->find('app:tracking:dispatch-due'));
        $tester->execute([]);

        return $tester->getDisplay();
    }

    /** @param \Closure(): string $work */
    private function whileDisabled(\Closure $work): string
    {
        static::ensureKernelShutdown();
        $_SERVER['TRACKING_ENABLED'] = $_ENV['TRACKING_ENABLED'] = '0';
        try {
            $this->client = static::createClient();

            return $work();
        } finally {
            $_SERVER['TRACKING_ENABLED'] = $_ENV['TRACKING_ENABLED'] = '1';
        }
    }

    private function makeDue(): void
    {
        $this->em()->getConnection()->executeStatement("UPDATE tracking_topic SET next_run_at = '2000-01-01 00:00:00'");
    }

    private function nextRun(string $topicId): int
    {
        return (int) strtotime($this->em()->getConnection()->fetchOne('SELECT next_run_at FROM tracking_topic WHERE id = ?', [$topicId]) . ' UTC');
    }

    /** @param array<string, mixed> $values */
    private function insertRun(string $topicId, array $values = []): string
    {
        $id = \Symfony\Component\Uid\Uuid::v7()->toRfc4122();
        $this->em()->getConnection()->insert('tracking_run', $values + [
            'id' => $id, 'instance_id' => self::INSTANCE_A, 'topic_id' => $topicId, 'trigger_type' => 'manual', 'requested_by' => 'user-n', 'status' => 'succeeded', 'created_at' => TrackingStore::now(),
        ]);

        return $id;
    }

    /**
     * A result with one price point.
     *
     * @param array<string, mixed> $values
     */
    private function insertResult(string $topicId, array $values): string
    {
        $id = \Symfony\Component\Uid\Uuid::v7()->toRfc4122();
        $now = TrackingStore::now();
        $db = $this->em()->getConnection();
        $db->insert('tracking_result', $values + [
            'id' => $id, 'instance_id' => self::INSTANCE_A, 'topic_id' => $topicId, 'url' => 'https://a.pl/1', 'url_hash' => $id, 'domain' => 'a.pl', 'title' => 'A', 'kind' => 'listing',
            'price' => 4, 'currency' => 'PLN', 'provider' => 'tavily', 'state' => 'active', 'first_seen_at' => $now, 'last_seen_at' => $now, 'first_run_id' => 'r',
        ]);
        $db->insert('tracking_price_point', ['id' => $id, 'instance_id' => $values['instance_id'] ?? self::INSTANCE_A, 'topic_id' => $topicId, 'result_id' => $id, 'price' => 5, 'currency' => 'PLN', 'provider' => 'tavily', 'seen_at' => $now]);

        return $id;
    }
}
