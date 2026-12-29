<?php

declare(strict_types=1);

namespace App\Tests\Functional;

use App\Ai\AiProvider;
use App\Ai\Crypto\AiKeyCipher;
use App\Entity\AiIntegration;
use App\Tracking\TrackingRunner;

/** Keys, topics, runs and results of the tracking tests. No request leaves: vendors are App\Tests\Support\ProviderFake. */
abstract class TrackingTestCase extends DashboardWebTestCase
{
    protected const URL = '/dashboard/tracking';
    protected const VIEW = ['tracking.view'];
    protected const MANAGE = ['tracking.view', 'tracking.annotate', 'tracking.manage', 'integrations.manage'];
    protected const TAVILY = 'api.tavily.com';

    protected string $canary;
    private int $logOffset = 0;

    protected function setUp(): void
    {
        parent::setUp();
        $this->em()->getConnection()->executeStatement('DELETE FROM ai_integration');
        $this->canary = 'sk-test-' . bin2hex(random_bytes(16));
        clearstatcache();
        $this->logOffset = is_file($this->logFile()) ? (int) filesize($this->logFile()) : 0;
    }

    protected function key(AiProvider $provider, string $instance = self::INSTANCE_A, ?string $model = null): void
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
    protected function user(array $permissions, string $id = 'user-a'): string
    {
        return $this->token($id, $permissions);
    }

    /**
     * @param array<string, mixed> $filters
     *
     * @return array<string, mixed>
     */
    protected function topicBody(array $filters = []): array
    {
        return ['type' => 'real_estate', 'name' => 'Wrocław', 'schedule' => 'weekly', 'filters' => $filters + ['city' => 'Wrocław', 'priceMax' => 750000]];
    }

    /**
     * @param array<string, mixed> $filters
     *
     * @return array<string, mixed>
     */
    protected function createTopic(array $filters = []): array
    {
        $response = $this->api('POST', self::URL . '/topics', $this->user(self::MANAGE), $this->topicBody($filters));
        self::assertSame(201, $response->getStatusCode(), (string) $response->getContent());

        return $this->json($response);
    }

    protected function runNow(string $topicId): string
    {
        $response = $this->api('POST', self::URL . '/topics/' . $topicId . '/runs', $this->user(self::MANAGE), []);
        self::assertSame(202, $response->getStatusCode(), (string) $response->getContent());

        return $this->json($response)['id'];
    }

    /** @return array<string, mixed> */
    protected function execute(string $runId): array
    {
        static::getContainer()->get(TrackingRunner::class)->execute($runId);

        return $this->json($this->api('GET', self::URL . '/runs/' . $runId, $this->user(self::MANAGE)));
    }

    /** @return array<string, mixed> */
    protected function results(string $topicId, string $user = 'user-a'): array
    {
        return $this->json($this->api('GET', self::URL . '/topics/' . $topicId . '/results', $this->user(self::VIEW, $user)));
    }

    /**
     * @param list<string> $permissions
     *
     * @return array<string, mixed>
     */
    protected function meta(array $permissions = self::VIEW, string $user = 'user-a'): array
    {
        return $this->json($this->api('GET', self::URL . '/meta', $this->user($permissions, $user)));
    }

    /** @return array<string, mixed>|null */
    protected function row(string $resultId): ?array
    {
        return $this->em()->getConnection()->fetchAssociative('SELECT * FROM tracking_result WHERE id = ?', [$resultId]) ?: null;
    }

    protected function rowsIn(string $table): int
    {
        return (int) $this->em()->getConnection()->fetchOne('SELECT COUNT(*) FROM ' . $table);
    }

    protected function logFile(): string
    {
        return static::getContainer()->getParameter('kernel.logs_dir') . '/test.log';
    }

    /** What this test has logged so far. */
    protected function log(): string
    {
        clearstatcache();

        return is_file($this->logFile()) ? (string) file_get_contents($this->logFile(), false, null, $this->logOffset) : '';
    }

    /** SR-T17: the key and vendor messages reach neither the log nor the database. */
    protected function assertNoSecret(): void
    {
        self::assertStringNotContainsString($this->canary, $this->log());
        $db = $this->em()->getConnection();
        foreach (['tracking_run', 'tracking_topic', 'tracking_result', 'tracking_provider_state'] as $table) {
            self::assertStringNotContainsString($this->canary, (string) json_encode($db->fetchAllAssociative('SELECT * FROM ' . $table)));
        }
    }
}
