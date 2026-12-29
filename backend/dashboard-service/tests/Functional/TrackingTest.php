<?php

declare(strict_types=1);

namespace App\Tests\Functional;

use App\Ai\AiProvider;
use App\Ai\Crypto\AiKeyCipher;
use App\Entity\AiIntegration;
use App\Tests\Support\ProviderFake;
use App\Tracking\TrackingRunner;
use App\Tracking\TrackingStore;
use PHPUnit\Framework\Attributes\DataProvider;
use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Component\Console\Tester\CommandTester;

/** Tracking: permissions, instance isolation, key failover, money limit, result validation, secrets. */
final class TrackingTest extends DashboardWebTestCase
{
    private const URL = '/dashboard/tracking';
    private const VIEW = ['tracking.view'];
    private const MANAGE = ['tracking.view', 'tracking.manage', 'integrations.manage'];
    private const GEMINI = 'generativelanguage.googleapis.com';
    private const TAVILY = 'api.tavily.com';
    private const ANTHROPIC = 'api.anthropic.com';
    private const OPENAI = 'api.openai.com';

    private string $canary;
    private int $logOffset = 0;

    protected function setUp(): void
    {
        parent::setUp();
        $this->em()->getConnection()->executeStatement('DELETE FROM ai_integration');
        $this->canary = 'sk-test-' . bin2hex(random_bytes(16));
        clearstatcache();
        $this->logOffset = is_file($this->logFile()) ? (int) filesize($this->logFile()) : 0;
    }

    public function testRunUsesTheFirstKeyAndStoresOnlyLinkAndFacts(): void
    {
        $this->key(AiProvider::Tavily);
        ProviderFake::queue(self::TAVILY, 200, ['results' => [
            ['url' => 'https://www.otodom.pl/pl/oferta/mieszkanie-ID4abc?utm_source=x', 'title' => '3 pokoje, Krzyki 58 m2 729 000 zł', 'content' => 'SNIPPET-TEXT tel 600 100 200'],
            ['url' => 'https://www.otodom.pl/pl/wyniki/sprzedaz/mieszkanie/wroclaw', 'title' => 'Mieszkania na sprzedaż Wrocław', 'content' => ''],
            ['url' => 'https://www.otodom.pl/pl/oferta/za-drogie-ID9', 'title' => 'Penthouse 2 000 000 zł', 'content' => ''],
            ['url' => 'http://www.otodom.pl/pl/oferta/bez-tls-1', 'title' => 'x', 'content' => ''],
            ['url' => 'javascript:alert(1)', 'title' => 'x', 'content' => ''],
        ]]);

        $topic = $this->createTopic();
        $run = $this->execute($topic['lastRun']['id']);

        self::assertSame('succeeded', $run['status']);
        self::assertSame('tavily', $run['provider']);
        self::assertSame(3, $run['rejectedCount']);
        $results = $this->results($topic['id']);
        self::assertCount(1, $results['items']);
        self::assertCount(1, $results['listPages']);
        $item = $results['items'][0];
        self::assertSame('https://www.otodom.pl/pl/oferta/mieszkanie-ID4abc', $item['url']);
        self::assertSame(729000.0, (float) $item['price']);
        self::assertSame(58.0, (float) $item['areaM2']);
        self::assertTrue($item['isNew']);
        $stored = json_encode($this->em()->getConnection()->fetchAllAssociative('SELECT * FROM tracking_result'));
        self::assertStringNotContainsString('SNIPPET-TEXT', (string) $stored);

        // SR-T21: only criteria leave; SR-T09: the same message twice calls the vendor once.
        self::assertStringNotContainsString('user-a', (string) json_encode(ProviderFake::$calls[0]['body']));
        $this->execute($run['id']);
        self::assertCount(1, ProviderFake::$calls);

        // Seen is per user.
        $response = $this->api('POST', self::URL . '/topics/' . $topic['id'] . '/seen', $this->user(self::VIEW), ['upTo' => (new \DateTimeImmutable())->format(\DATE_ATOM)]);
        self::assertSame(204, $response->getStatusCode(), (string) $response->getContent());
        self::assertSame(0, $this->results($topic['id'])['counts']['new']);
        self::assertSame(1, $this->results($topic['id'], 'other-user')['counts']['new']);

        // Hidden results do not come back.
        $this->api('PATCH', self::URL . '/results/' . $item['id'], $this->user(self::MANAGE), ['state' => 'hidden']);
        self::assertSame(0, $this->results($topic['id'])['counts']['all']);
    }

    public function testFailsOverToTheNextKeyAndRemembersTheBlock(): void
    {
        $this->key(AiProvider::Gemini);
        $this->key(AiProvider::Tavily);
        ProviderFake::queue(self::GEMINI, 429, '{"error":{"message":"Quota exceeded PerDay ' . $this->canary . '"}}');
        ProviderFake::queue(self::TAVILY, 200, ['results' => []]);

        $topic = $this->createTopic();
        $run = $this->execute($topic['lastRun']['id']);

        self::assertSame('succeeded', $run['status']);
        self::assertEquals([['provider' => 'gemini', 'outcome' => 'quota'], ['provider' => 'tavily', 'outcome' => 'ok']], $run['attempts']);
        $gemini = $this->meta()['providers'][0];
        self::assertSame(['gemini', 'blocked', 'quota'], [$gemini['provider'], $gemini['state'], $gemini['reason']]);
        self::assertNotNull($gemini['retryAt']);

        // A blocked key is not asked again.
        ProviderFake::queue(self::TAVILY, 200, ['results' => []]);
        $second = $this->execute($this->runNow($topic['id']));
        self::assertSame('succeeded', $second['status']);
        self::assertSame([self::GEMINI, self::TAVILY, self::TAVILY], array_column(ProviderFake::$calls, 'host'));
        $this->assertNoSecret();
    }

    public function testAllKeysExhaustedEndsWithoutLoop(): void
    {
        $this->key(AiProvider::Gemini);
        $this->key(AiProvider::Tavily);
        $this->key(AiProvider::OpenAi);
        ProviderFake::queue(self::GEMINI, 401, '{"error":"bad key ' . $this->canary . '"}');
        ProviderFake::queue(self::TAVILY, 432);
        ProviderFake::queue(self::OPENAI, 429, '{"error":{"code":"insufficient_quota"}}');

        $topic = $this->createTopic();
        $run = $this->execute($topic['lastRun']['id']);

        self::assertSame('failed', $run['status']);
        self::assertSame('all_providers_exhausted', $run['errorCode']);
        self::assertSame(['auth', 'quota', 'quota'], array_column($run['attempts'], 'outcome'));
        self::assertCount(3, ProviderFake::$calls);
        self::assertSame(0.0, (float) $this->meta()['budget']['spentUsd']);
        $response = $this->api('POST', self::URL . '/topics/' . $topic['id'] . '/runs', $this->user(self::MANAGE), []);
        self::assertSame(429, $response->getStatusCode());
        self::assertSame('tracking_providers_exhausted', $this->json($response)['code']);
        $this->assertNoSecret();
    }

    public function testTimeoutOfAPaidKeyChargesTheReservation(): void
    {
        $this->key(AiProvider::Anthropic);
        ProviderFake::queue(self::ANTHROPIC, 200, [], 'Idle timeout reached ' . $this->canary);

        $topic = $this->createTopic();
        $run = $this->execute($topic['lastRun']['id']);

        self::assertSame('failed', $run['status']);
        $budget = $this->meta()['budget'];
        self::assertSame(0.25, (float) $budget['spentUsd']);
        self::assertSame(0.0, (float) $budget['reservedUsd']);
        $this->assertNoSecret();
    }

    public function testMonthlyLimitCannotBeExceededByParallelBookings(): void
    {
        $store = static::getContainer()->get(TrackingStore::class);
        $one = $store->insertRun(self::INSTANCE_A, 't1', 'manual', 'u');
        $two = $store->insertRun(self::INSTANCE_A, 't2', 'manual', 'u');
        $store->claimRun($one);
        $store->claimRun($two);

        self::assertTrue($store->reserve(self::INSTANCE_A, $one, 250_000, 400_000));
        self::assertFalse($store->reserve(self::INSTANCE_A, $two, 250_000, 400_000));
        $store->settle(self::INSTANCE_A, $one, 100_000);
        $store->settle(self::INSTANCE_A, $one, 100_000);
        self::assertSame(['reserved' => 0, 'spent' => 100_000], $store->budget(self::INSTANCE_A));
    }

    public function testClaudeItemsMustComeFromItsSearchResults(): void
    {
        $this->key(AiProvider::Anthropic);
        $searched = ['type' => 'web_search_tool_result', 'content' => [['type' => 'web_search_result', 'url' => 'https://olx.pl/d/oferta/a-ID1.html', 'title' => '<img src=x onerror=alert(1)> Kawalerka']]];
        $item = static fn (string $url): array => ['url' => $url, 'kind' => 'listing', 'price' => null, 'currency' => null, 'areaM2' => null, 'rooms' => null, 'location' => 'a@b.pl', 'publishedAt' => null];
        ProviderFake::queue(self::ANTHROPIC, 200, ['stop_reason' => 'pause_turn', 'content' => [$searched], 'usage' => ['input_tokens' => 1000, 'output_tokens' => 10, 'server_tool_use' => ['web_search_requests' => 2]]]);
        ProviderFake::queue(self::ANTHROPIC, 200, ['stop_reason' => 'tool_use', 'usage' => ['input_tokens' => 1000, 'output_tokens' => 10], 'content' => [
            ['type' => 'tool_use', 'name' => 'report_offers', 'input' => ['items' => [$item('https://olx.pl/d/oferta/a-ID1.html'), $item('https://phishing.example.com/oferta/1')]]],
        ]]);

        $topic = $this->createTopic();
        $run = $this->execute($topic['lastRun']['id']);

        self::assertSame('succeeded', $run['status']);
        self::assertSame(1, $run['rejectedCount']);
        self::assertGreaterThan(0.02, $run['costUsd']);
        self::assertSame(3, ProviderFake::$calls[1]['body']['tools'][0]['max_uses']);
        self::assertSame(['web_search', 'report_offers'], array_column(ProviderFake::$calls[0]['body']['tools'], 'name'));
        $results = $this->results($topic['id'])['items'];
        self::assertCount(1, $results);
        self::assertNull($results[0]['price']);
        self::assertSame('…', $results[0]['location']);
    }

    public function testGeminiItemsComeFromCitations(): void
    {
        $this->key(AiProvider::Gemini);
        $text = "- Kawalerka Krzyki | 450 000 zł | 31 m² | 1 | Wrocław\n";
        ProviderFake::queue(self::GEMINI, 200, ['steps' => [
            ['type' => 'google_search_result', 'result' => [['search_suggestions' => '<div>suggest</div>']]],
            ['type' => 'model_output', 'content' => [['type' => 'text', 'text' => $text, 'annotations' => [
                ['type' => 'url_citation', 'url' => 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/abc', 'title' => 'otodom.pl', 'start_index' => 0, 'end_index' => strlen($text) - 1],
            ]]]],
        ]]);

        $topic = $this->createTopic(['domains' => ['otodom.pl']]);
        $run = $this->execute($topic['lastRun']['id']);

        self::assertSame('<div>suggest</div>', $run['searchSuggestionsHtml']);
        $item = $this->results($topic['id'])['items'][0];
        self::assertSame(['Kawalerka Krzyki', 'otodom.pl', 'Wrocław', 1], [$item['title'], $item['domain'], $item['location'], $item['rooms']]);
        self::assertSame(450000.0, (float) $item['price']);
        self::assertFalse(ProviderFake::$calls[0]['body']['store']);
        self::assertSame([['type' => 'google_search']], ProviderFake::$calls[0]['body']['tools']);
    }

    public function testOpenAiItemsMustBeAmongTheSources(): void
    {
        $this->key(AiProvider::OpenAi);
        $item = static fn (string $url): array => ['url' => $url, 'kind' => 'listing', 'price' => 1, 'currency' => 'PLN', 'areaM2' => null, 'rooms' => null, 'location' => null, 'publishedAt' => null];
        ProviderFake::queue(self::OPENAI, 200, ['usage' => ['input_tokens' => 100, 'output_tokens' => 100], 'output' => [
            ['type' => 'web_search_call', 'action' => ['sources' => [['url' => 'https://gratka.pl/oferta/1']]]],
            ['type' => 'function_call', 'name' => 'report_offers', 'arguments' => json_encode(['items' => [$item('https://gratka.pl/oferta/1'), $item('https://gratka.pl/oferta/2')]])],
        ]]);

        $topic = $this->createTopic();
        $run = $this->execute($topic['lastRun']['id']);

        self::assertSame([1, 1], [$run['foundCount'], $run['rejectedCount']]);
        self::assertFalse(ProviderFake::$calls[0]['body']['store']);
    }

    /** @return iterable<string, array{string, string, list<string>}> */
    public static function matrix(): iterable
    {
        $id = '00000000-0000-7000-8000-000000000001';
        $view = ['tracking.view'];
        $manage = ['tracking.manage'];
        foreach (
            [
            ['GET', '/meta', $view], ['GET', '/topics', $view], ['GET', "/topics/$id", $view], ['GET', "/topics/$id/results", $view],
            ['GET', "/runs/$id", $view], ['POST', "/topics/$id/seen", $view], ['POST', '/topics', $manage], ['PATCH', "/topics/$id", $manage],
            ['DELETE', "/topics/$id", $manage], ['POST', "/topics/$id/runs", $manage], ['PATCH', "/results/$id", $manage],
            ['GET', '/settings', ['integrations.manage']], ['PUT', '/settings', ['integrations.manage']],
            ] as [$method, $path, $needed]
        ) {
            yield "$method $path" => [$method, $path, $needed];
        }
    }

    /** @param list<string> $needed */
    #[DataProvider('matrix')]
    public function testPermissionMatrix(string $method, string $path, array $needed): void
    {
        $others = array_values(array_diff(['tracking.view', 'tracking.manage', 'integrations.manage', 'settings.view', 'todos.manage'], $needed));
        self::assertSame(403, $this->api($method, self::URL . $path, $this->user($others), [])->getStatusCode());
        self::assertNotSame(403, $this->api($method, self::URL . $path, $this->user($needed), [])->getStatusCode());
    }

    public function testAnotherInstanceSeesNothing(): void
    {
        $this->key(AiProvider::Tavily);
        ProviderFake::queue(self::TAVILY, 200, ['results' => [['url' => 'https://otodom.pl/pl/oferta/a-ID1', 'title' => 'A', 'content' => '']]]);
        $topic = $this->createTopic();
        $run = $this->execute($topic['lastRun']['id']);
        $result = $this->results($topic['id'])['items'][0];
        $other = $this->token('user-b', self::MANAGE, [self::INSTANCE_B]);

        foreach (
            [
            ['GET', '/topics/' . $topic['id'], null], ['GET', '/topics/' . $topic['id'] . '/results', null], ['GET', '/runs/' . $run['id'], null],
            ['POST', '/topics/' . $topic['id'] . '/runs', []], ['PATCH', '/topics/' . $topic['id'], ['version' => 1]],
            ['DELETE', '/topics/' . $topic['id'], null], ['PATCH', '/results/' . $result['id'], ['state' => 'hidden']],
            ['POST', '/topics/' . $topic['id'] . '/seen', ['upTo' => (new \DateTimeImmutable())->format(\DATE_ATOM)]],
            ] as [$method, $path, $body]
        ) {
            $response = $this->api($method, self::URL . $path, $other, $body ?? [], self::INSTANCE_B);
            self::assertSame(404, $response->getStatusCode(), "$method $path " . $response->getContent());
        }
        self::assertSame([], $this->json($this->api('GET', self::URL . '/topics', $other, null, self::INSTANCE_B))['items']);
        // B has no key of its own: A's key is never used for it.
        $response = $this->api('POST', self::URL . '/topics', $other, $this->topicBody(), self::INSTANCE_B);
        self::assertSame(201, $response->getStatusCode());
        self::assertNull($this->json($response)['lastRun']);
        self::assertCount(1, ProviderFake::$calls);
    }

    public function testValidation(): void
    {
        $token = $this->user(self::MANAGE);
        foreach (
            [
            ['filters' => ['city' => '']],
            ['filters' => ['city' => 'W', 'priceMin' => 10, 'priceMax' => 1]],
            ['filters' => ['city' => 'W', 'unknown' => 1]],
            ['filters' => ['city' => 'W', 'domains' => ['https://otodom.pl/x']]],
            ['filters' => ['city' => 'W', 'domains' => ['127.0.0.1']]],
            ['type' => 'flights'],
            ['instanceId' => self::INSTANCE_B],
            ] as $override
        ) {
            $response = $this->api('POST', self::URL . '/topics', $token, array_replace($this->topicBody(), $override));
            self::assertSame(422, $response->getStatusCode(), (string) json_encode($override));
        }
        for ($i = 0; $i < 10; ++$i) {
            self::assertSame(201, $this->api('POST', self::URL . '/topics', $token, $this->topicBody())->getStatusCode());
        }
        self::assertSame('tracking_topic_limit', $this->json($this->api('POST', self::URL . '/topics', $token, $this->topicBody()))['code']);
    }

    public function testAModelThatNeedsAPaidProjectIsNeverCalled(): void
    {
        $this->key(AiProvider::Gemini, model: 'gemini-3.5-flash-lite');

        $response = $this->api('POST', self::URL . '/topics', $this->user(self::MANAGE), $this->topicBody());

        self::assertSame(201, $response->getStatusCode(), (string) $response->getContent());
        self::assertSame('model_not_allowed', $this->meta()['providers'][0]['state']);
        self::assertCount(0, ProviderFake::$calls);
    }

    public function testCallsOfABilledFreeKeyCountAgainstTheMonthlyLimit(): void
    {
        $this->key(AiProvider::Tavily);
        $token = $this->user(self::MANAGE);
        $settings = ['providerOrder' => ['gemini', 'tavily', 'exa', 'brave', 'openai', 'anthropic'], 'monthlyLimitUsd' => 0.01, 'billedProviders' => ['tavily']];
        self::assertSame(200, $this->api('PUT', self::URL . '/settings', $token, $settings)->getStatusCode());
        ProviderFake::queue(self::TAVILY, 200, ['results' => []]);

        $topic = $this->createTopic();
        $this->execute($topic['lastRun']['id']);

        self::assertSame(0.01, (float) $this->meta()['budget']['spentUsd']);
        $tavily = $this->meta()['providers'][1];
        self::assertSame([true, 'budget'], [$tavily['paid'], $tavily['state']]);
        $response = $this->api('POST', self::URL . '/topics/' . $topic['id'] . '/runs', $token, []);
        self::assertSame('tracking_budget_exceeded', $this->json($response)['code']);
        self::assertCount(1, ProviderFake::$calls);

        // Omitted = unchanged; Brave is always billed and cannot be declared either way.
        unset($settings['billedProviders']);
        self::assertSame(200, $this->api('PUT', self::URL . '/settings', $token, $settings)->getStatusCode());
        self::assertTrue($this->meta()['providers'][1]['paid']);
        $brave = $this->meta()['providers'][3];
        self::assertSame([true, false], [$brave['paid'], $brave['billable']]);
        self::assertSame(422, $this->api('PUT', self::URL . '/settings', $token, $settings + ['billedProviders' => ['brave']])->getStatusCode());
    }

    public function testAReservationMadeAfterTheMonthTurnedIsSettledInItsOwnMonth(): void
    {
        $store = static::getContainer()->get(TrackingStore::class);
        $run = $store->insertRun(self::INSTANCE_A, 't1', 'manual', 'u');
        $store->claimRun($run);
        // Started in an earlier month, booked in the current one.
        $this->em()->getConnection()->executeStatement("UPDATE tracking_run SET started_at = '2000-01-31 23:59:59' WHERE id = ?", [$run]);

        self::assertTrue($store->reserve(self::INSTANCE_A, $run, 250_000, 400_000));
        $store->settle(self::INSTANCE_A, $run, 100_000);

        self::assertSame(['reserved' => 0, 'spent' => 100_000], $store->budget(self::INSTANCE_A));
    }

    public function testPatchWithOnlyTheVersionChangesNothing(): void
    {
        $this->key(AiProvider::Tavily);
        $topic = $this->createTopic();
        $url = self::URL . '/topics/' . $topic['id'];

        $same = $this->api('PATCH', $url, $this->user(self::MANAGE), ['version' => $topic['version']]);
        self::assertSame(200, $same->getStatusCode(), (string) $same->getContent());
        self::assertSame($topic['version'], $this->json($same)['version']);
        self::assertSame(409, $this->api('PATCH', $url, $this->user(self::MANAGE), ['version' => 99])->getStatusCode());
    }

    public function testSettingsKeepTheOrderAndCapTheLimit(): void
    {
        $token = $this->user(self::MANAGE);
        $order = ['tavily', 'gemini', 'exa', 'brave', 'anthropic', 'openai'];
        $response = $this->api('PUT', self::URL . '/settings', $token, ['providerOrder' => $order, 'monthlyLimitUsd' => 5]);
        self::assertSame(200, $response->getStatusCode(), (string) $response->getContent());
        self::assertSame($order, array_column($this->meta()['providers'], 'provider'));
        self::assertSame(5.0, (float) $this->meta()['budget']['limitUsd']);
        foreach ([['providerOrder' => ['tavily'], 'monthlyLimitUsd' => 5], ['providerOrder' => $order, 'monthlyLimitUsd' => 500], ['providerOrder' => [...$order, 'tavily'], 'monthlyLimitUsd' => 1]] as $body) {
            self::assertSame(422, $this->api('PUT', self::URL . '/settings', $token, $body)->getStatusCode());
        }
    }

    public function testScheduledTopicsAreBookedOnceAndStaleRunsAreCharged(): void
    {
        $this->key(AiProvider::Tavily);
        $topic = $this->createTopic();
        $db = $this->em()->getConnection();
        $db->executeStatement("UPDATE tracking_run SET created_at = '2000-01-01 00:00:00'");
        $db->executeStatement("UPDATE tracking_topic SET next_run_at = '2000-01-01 00:00:00'");

        $tester = new CommandTester((new Application(static::$kernel))->find('app:tracking:dispatch-due'));
        $tester->execute([]);
        $tester->execute([]);

        self::assertSame(2, (int) $db->fetchOne('SELECT COUNT(*) FROM tracking_run'));
        self::assertSame('interrupted', $db->fetchOne('SELECT error_code FROM tracking_run WHERE id = ?', [$topic['lastRun']['id']]));
        self::assertGreaterThan(TrackingStore::now('+6 days'), $db->fetchOne('SELECT next_run_at FROM tracking_topic'));
        self::assertCount(0, ProviderFake::$calls);
    }

    private function key(AiProvider $provider, string $instance = self::INSTANCE_A, ?string $model = null): void
    {
        $cipher = static::getContainer()->get(AiKeyCipher::class);
        $integration = new AiIntegration($instance, $provider, $cipher->encrypt($this->canary, $instance, $provider), substr($this->canary, -4), 'admin');
        if ($model !== null) {
            $integration->changeModel($model, 'admin');
        }
        $this->em()->persist($integration);
        $this->em()->flush();
    }

    /** @param list<string> $permissions */
    private function user(array $permissions, string $id = 'user-a'): string
    {
        return $this->token($id, $permissions);
    }

    /**
     * @param array<string, mixed> $filters
     *
     * @return array<string, mixed>
     */
    private function topicBody(array $filters = []): array
    {
        return ['type' => 'real_estate', 'name' => 'Wrocław', 'schedule' => 'weekly', 'filters' => $filters + ['city' => 'Wrocław', 'priceMax' => 750000]];
    }

    /**
     * @param array<string, mixed> $filters
     *
     * @return array<string, mixed>
     */
    private function createTopic(array $filters = []): array
    {
        $response = $this->api('POST', self::URL . '/topics', $this->user(self::MANAGE), $this->topicBody($filters));
        self::assertSame(201, $response->getStatusCode(), (string) $response->getContent());

        return $this->json($response);
    }

    private function runNow(string $topicId): string
    {
        $response = $this->api('POST', self::URL . '/topics/' . $topicId . '/runs', $this->user(self::MANAGE), []);
        self::assertSame(202, $response->getStatusCode(), (string) $response->getContent());

        return $this->json($response)['id'];
    }

    /** @return array<string, mixed> */
    private function execute(string $runId): array
    {
        static::getContainer()->get(TrackingRunner::class)->execute($runId);

        return $this->json($this->api('GET', self::URL . '/runs/' . $runId, $this->user(self::VIEW)));
    }

    /** @return array<string, mixed> */
    private function results(string $topicId, string $user = 'user-a'): array
    {
        return $this->json($this->api('GET', self::URL . '/topics/' . $topicId . '/results', $this->user(self::VIEW, $user)));
    }

    /** @return array<string, mixed> */
    private function meta(): array
    {
        return $this->json($this->api('GET', self::URL . '/meta', $this->user(self::VIEW)));
    }

    private function logFile(): string
    {
        return static::getContainer()->getParameter('kernel.logs_dir') . '/test.log';
    }

    /** SR-T17: the key and vendor messages reach neither the log nor the database. */
    private function assertNoSecret(): void
    {
        clearstatcache();
        $log = is_file($this->logFile()) ? (string) file_get_contents($this->logFile(), false, null, $this->logOffset) : '';
        self::assertStringNotContainsString($this->canary, $log);
        $db = $this->em()->getConnection();
        foreach (['tracking_run', 'tracking_topic', 'tracking_result', 'tracking_provider_state'] as $table) {
            self::assertStringNotContainsString($this->canary, (string) json_encode($db->fetchAllAssociative('SELECT * FROM ' . $table)));
        }
    }
}
