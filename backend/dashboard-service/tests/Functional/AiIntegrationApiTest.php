<?php

declare(strict_types=1);

namespace App\Tests\Functional;

use App\Ai\AiProvider;
use App\Ai\Crypto\AiKeyCipher;
use App\Entity\AiIntegration;
use Doctrine\DBAL\Exception\NotNullConstraintViolationException;
use Doctrine\DBAL\Exception\UniqueConstraintViolationException;
use MyDashboard\Shared\Testing\OpenApiContractAssertions;
use Nelmio\ApiDocBundle\ApiDocGenerator;
use PHPUnit\Framework\Attributes\DataProvider;

/**
 * W9: AI integrations in the settings (SR-1..SR-13, SR-16, SR-21): permissions per method, key never returned or
 * stored/logged in the clear, instance isolation, validation, headers, limiter, audit.
 */
final class AiIntegrationApiTest extends DashboardWebTestCase
{
    use OpenApiContractAssertions;

    private const URL = '/dashboard/settings/ai-integrations';
    private const VIEW = ['settings.view'];
    private const MANAGE = ['settings.view', 'integrations.manage'];

    private string $canary;
    private int $logOffset = 0;
    private string $originalKeyFile = '';

    protected function setUp(): void
    {
        parent::setUp();
        $connection = $this->em()->getConnection();
        $connection->executeStatement('DELETE FROM ai_integration_audit');
        $connection->executeStatement('DELETE FROM ai_integration');
        // Generated per test, never a literal in the repo.
        $this->canary = 'sk-test-' . bin2hex(random_bytes(16));
        clearstatcache();
        $this->logOffset = is_file($this->logFile()) ? (int) filesize($this->logFile()) : 0;
        $this->originalKeyFile = (string) ($_SERVER['AI_KEYS_ENCRYPTION_KEY_FILE'] ?? '');
        // The limiter state lives in a filesystem pool of the test env (kernel resets would empty an array pool).
        static::getContainer()->get('cache.ai_limiter_test')->clear();
    }

    protected function tearDown(): void
    {
        $this->useKeyFile($this->originalKeyFile);
        parent::tearDown();
    }

    private function useKeyFile(string $path): void
    {
        $_SERVER['AI_KEYS_ENCRYPTION_KEY_FILE'] = $_ENV['AI_KEYS_ENCRYPTION_KEY_FILE'] = $path;
        putenv('AI_KEYS_ENCRYPTION_KEY_FILE=' . $path);
    }

    private function logFile(): string
    {
        return static::getContainer()->getParameter('kernel.logs_dir') . '/test.log';
    }

    private function newLogLines(): string
    {
        clearstatcache();

        return (string) file_get_contents($this->logFile(), false, null, $this->logOffset);
    }

    private function admin(string $user = 'admin-a', string $instance = self::INSTANCE_A): string
    {
        return $this->token($user, self::MANAGE, [$instance]);
    }

    /**
     * @param array<string, mixed> $body
     *
     * @return array<string, mixed>
     */
    private function put(string $provider, array $body, ?string $token = null, ?string $instance = self::INSTANCE_A): array
    {
        $response = $this->api('PUT', self::URL . '/' . $provider, $token ?? $this->admin(), $body, $instance);
        self::assertSame(200, $response->getStatusCode(), (string) $response->getContent());

        return $this->json($response);
    }

    private function assertNoSecret(string $haystack, string $where, bool $ciphertextAllowed = false): void
    {
        self::assertStringNotContainsString($this->canary, $haystack, $where);
        self::assertStringNotContainsString(substr($this->canary, 0, 14), $haystack, $where . ' (prefix)');
        if (!$ciphertextAllowed) {
            self::assertDoesNotMatchRegularExpression('/v[0-9]+:[A-Za-z0-9+\/]{40,}/', $haystack, $where . ' (ciphertext)');
        }
    }

    /**
     * @phpstan-impure
     *
     * @return list<array<string, mixed>>
     */
    private function dbRows(string $table): array
    {
        return $this->em()->getConnection()->fetchAllAssociative('SELECT * FROM ' . $table);
    }

    private function rowCount(string $table): int
    {
        return (int) $this->em()->getConnection()->fetchOne('SELECT COUNT(*) FROM ' . $table);
    }

    // --- SR-1 / SR-2 / SR-16: permissions per method -------------------------------------------------------------

    public function testPermissionMatrix(): void
    {
        $none = $this->token('u-none', ['todos.view']);
        $viewer = $this->token('u-view', self::VIEW);
        $settingsManager = $this->token('u-sm', ['settings.view', 'settings.manage']);
        $manager = $this->admin();
        $onlyManage = $this->token('u-om', ['integrations.manage']);
        $body = ['apiKey' => $this->canary];

        $this->client->request('GET', self::URL);
        self::assertSame(401, $this->client->getResponse()->getStatusCode());

        // GET: settings.view only.
        self::assertSame(403, $this->api('GET', self::URL, $none)->getStatusCode());
        self::assertSame(200, $this->api('GET', self::URL, $viewer)->getStatusCode());
        self::assertSame(200, $this->api('GET', self::URL, $manager)->getStatusCode());
        self::assertSame(403, $this->api('GET', self::URL, $onlyManage)->getStatusCode());

        // PUT / DELETE / other methods: integrations.manage only; settings.manage is NOT enough.
        foreach ([$none, $viewer, $settingsManager] as $token) {
            self::assertSame(403, $this->api('PUT', self::URL . '/gemini', $token, $body)->getStatusCode());
            self::assertSame(403, $this->api('DELETE', self::URL . '/gemini', $token)->getStatusCode());
        }
        self::assertSame(0, $this->rowCount('ai_integration'));
        self::assertSame(200, $this->api('PUT', self::URL . '/gemini', $onlyManage, $body)->getStatusCode());
        self::assertSame(204, $this->api('DELETE', self::URL . '/gemini', $onlyManage)->getStatusCode());

        // Other methods have no route (405, answered by the router): never a silent success.
        foreach ([$none, $viewer, $settingsManager, $manager] as $token) {
            self::assertSame(405, $this->api('POST', self::URL, $token, $body)->getStatusCode());
            self::assertSame(405, $this->api('PATCH', self::URL . '/gemini', $token, $body)->getStatusCode());
        }
        self::assertSame(0, $this->rowCount('ai_integration'));
    }

    public function testErrorOrderIs401Then403Then404(): void
    {
        $this->client->request('PUT', self::URL . '/nope', server: ['CONTENT_TYPE' => 'application/json'], content: '{}');
        self::assertSame(401, $this->client->getResponse()->getStatusCode());

        self::assertSame(403, $this->api('PUT', self::URL . '/nope', $this->token('v', self::VIEW), [])->getStatusCode());
        self::assertSame(404, $this->api('PUT', self::URL . '/nope', $this->admin(), [])->getStatusCode());
        self::assertSame(404, $this->api('DELETE', self::URL . '/nope', $this->admin())->getStatusCode());
    }

    public function testStatusListsAllThreeVendorsWithAFixedShape(): void
    {
        $body = $this->json($this->api('GET', self::URL, $this->token('v', self::VIEW)));

        self::assertTrue($body['encryptionAvailable']);
        self::assertSame(['gemini', 'openai', 'anthropic', 'tavily', 'exa', 'brave'], array_column($body['items'], 'provider'));
        foreach ($body['items'] as $item) {
            self::assertSame(['provider', 'label', 'configured', 'enabled', 'keyLast4', 'model', 'updatedAt'], array_keys($item));
            self::assertFalse($item['configured']);
            self::assertNull($item['keyLast4']);
        }
    }

    // --- SR-4 / SR-7: the key is write-only, encrypted at rest ---------------------------------------------------

    public function testKeyIsWriteOnlyAndEncryptedAtRest(): void
    {
        $saved = $this->put('openai', ['apiKey' => $this->canary, 'model' => 'gpt-4o-mini']);

        self::assertSame(['provider', 'label', 'configured', 'enabled', 'keyLast4', 'model', 'updatedAt'], array_keys($saved));
        self::assertTrue($saved['configured']);
        self::assertTrue($saved['enabled']);
        self::assertSame(substr($this->canary, -4), $saved['keyLast4']);
        self::assertSame('gpt-4o-mini', $saved['model']);

        $responses = [
            json_encode($saved),
            (string) $this->api('GET', self::URL, $this->token('v', self::VIEW))->getContent(),
            (string) $this->api('GET', self::URL . '/audit', $this->admin())->getContent(),
        ];
        foreach ($responses as $i => $content) {
            $this->assertNoSecret((string) $content, 'response ' . $i);
        }

        $rows = $this->dbRows('ai_integration');
        self::assertCount(1, $rows);
        self::assertStringStartsWith('v1:', $rows[0]['api_key_encrypted']);
        self::assertSame(AiProvider::OpenAi->value, $rows[0]['provider']);
        self::assertSame(self::INSTANCE_A, $rows[0]['instance_id']);
        // No plain text anywhere in the database (every column of both tables).
        $this->assertNoSecret(json_encode([$rows, $this->dbRows('ai_integration_audit')], JSON_THROW_ON_ERROR), 'database', true);

        // The ciphertext decrypts back to the key, and only in its own context.
        /** @var AiKeyCipher $cipher */
        $cipher = static::getContainer()->get(AiKeyCipher::class);
        self::assertSame($this->canary, $cipher->decrypt($rows[0]['api_key_encrypted'], self::INSTANCE_A, AiProvider::OpenAi));
    }

    public function testUpdateKeepsTheStoredKeyWhenNoneIsSent(): void
    {
        $this->put('gemini', ['apiKey' => $this->canary]);
        $before = $this->dbRows('ai_integration')[0]['api_key_encrypted'];

        $updated = $this->put('gemini', ['enabled' => false, 'model' => 'gemini-1.5-flash']);
        self::assertFalse($updated['enabled']);
        self::assertSame('gemini-1.5-flash', $updated['model']);
        self::assertSame($before, $this->dbRows('ai_integration')[0]['api_key_encrypted']);

        $this->put('gemini', ['apiKey' => '', 'model' => null]);
        self::assertSame($before, $this->dbRows('ai_integration')[0]['api_key_encrypted']);
        self::assertNull($this->json($this->api('GET', self::URL, $this->admin()))['items'][0]['model']);

        $replacement = 'sk-test-' . bin2hex(random_bytes(16));
        $replaced = $this->put('gemini', ['apiKey' => $replacement]);
        self::assertSame(substr($replacement, -4), $replaced['keyLast4']);
        self::assertNotSame($before, $this->dbRows('ai_integration')[0]['api_key_encrypted']);
        self::assertSame(1, $this->rowCount('ai_integration'));
    }

    public function testCreatingWithoutAKeyIsRejected(): void
    {
        $response = $this->api('PUT', self::URL . '/anthropic', $this->admin(), ['enabled' => true]);

        self::assertSame(422, $response->getStatusCode());
        self::assertSame('apiKey', $this->json($response)['violations'][0]['propertyPath']);
        self::assertSame(0, $this->rowCount('ai_integration'));
    }

    // --- SR-4: no encryption key -> 503, nothing stored ----------------------------------------------------------

    public function testWithoutEncryptionKeyWritesAre503AndNothingIsStored(): void
    {
        $this->put('anthropic', ['apiKey' => $this->canary]);
        $this->useKeyFile('/nonexistent/AI_KEYS_ENCRYPTION_KEY');

        $other = 'sk-test-' . bin2hex(random_bytes(16));
        $response = $this->api('PUT', self::URL . '/openai', $this->admin(), ['apiKey' => $other]);
        self::assertSame(503, $response->getStatusCode());
        self::assertSame('application/problem+json', $response->headers->get('Content-Type'));
        self::assertSame('ai_integrations_unavailable', $this->json($response)['code']);
        self::assertStringNotContainsString($other, (string) $response->getContent());
        self::assertSame(1, $this->rowCount('ai_integration'));

        $status = $this->json($this->api('GET', self::URL, $this->token('v', self::VIEW)));
        self::assertFalse($status['encryptionAvailable']);

        // Deleting does not need the key.
        self::assertSame(204, $this->api('DELETE', self::URL . '/anthropic', $this->admin())->getStatusCode());
        self::assertSame(0, $this->rowCount('ai_integration'));
    }

    // --- SR-10: validation --------------------------------------------------------------------------------------

    /** @return iterable<string, array{array<string, mixed>, string}> */
    public static function invalidPayloads(): iterable
    {
        $key = 'sk-test-aaaaaaaaaaaaaaaaaaaa';

        yield 'too short' => [['apiKey' => 'sk-short'], 'apiKey'];
        yield 'too long' => [['apiKey' => 'sk-' . str_repeat('a', 510)], 'apiKey'];
        yield 'space' => [['apiKey' => 'sk-test-aaaaaaaaaa bbbbbbbbbb'], 'apiKey'];
        yield 'CRLF' => [['apiKey' => "sk-test-aaaaaaaaaaaaaaaa\r\nX-Evil: 1"], 'apiKey'];
        yield 'NUL' => [['apiKey' => "sk-test-aaaaaaaaaaaaaaaa\0bbb"], 'apiKey'];
        yield 'trailing newline' => [['apiKey' => "sk-test-aaaaaaaaaaaaaaaaaaaa\n"], 'apiKey'];
        yield 'non ascii' => [['apiKey' => 'sk-test-aaaaaaaaaaaaaaaaaaą'], 'apiKey'];
        yield 'quote' => [['apiKey' => 'sk-test-aaaaaaaaaaaa"aaaaaaa'], 'apiKey'];
        yield 'array key' => [['apiKey' => ['sk-test-aaaaaaaaaaaaaaaaaaaa']], 'apiKey'];
        yield 'number key' => [['apiKey' => 12345678901234567890], 'apiKey'];
        yield 'model slash' => [['apiKey' => $key, 'model' => 'a/b'], 'model'];
        yield 'model dotdot' => [['apiKey' => $key, 'model' => 'a..b'], 'model'];
        yield 'model traversal' => [['apiKey' => $key, 'model' => '../v1/files'], 'model'];
        yield 'model semicolon' => [['apiKey' => $key, 'model' => 'a;b'], 'model'];
        yield 'model 101 chars' => [['apiKey' => $key, 'model' => str_repeat('m', 101)], 'model'];
        yield 'model array' => [['apiKey' => $key, 'model' => ['x']], 'model'];
        yield 'enabled string' => [['apiKey' => $key, 'enabled' => 'yes'], 'enabled'];
        yield 'unknown field' => [['apiKey' => $key, 'instanceId' => self::INSTANCE_B], ''];
        yield 'mass assignment' => [['apiKey' => $key, 'keyLast4' => 'xxxx', 'apiKeyEncrypted' => 'v1:abc'], ''];
    }

    /** @param array<string, mixed> $payload */
    #[DataProvider('invalidPayloads')]
    public function testInvalidPayloadIs422AndNothingIsStored(array $payload, string $field): void
    {
        $response = $this->api('PUT', self::URL . '/gemini', $this->admin(), $payload);

        self::assertSame(422, $response->getStatusCode(), (string) $response->getContent());
        self::assertSame('application/problem+json', $response->headers->get('Content-Type'));
        if ($field !== '') {
            self::assertSame($field, $this->json($response)['violations'][0]['propertyPath']);
        }
        // The rejected value is never echoed.
        foreach (['apiKey', 'model'] as $name) {
            if (isset($payload[$name]) && is_string($payload[$name]) && strlen($payload[$name]) > 6) {
                self::assertStringNotContainsString(trim($payload[$name]), (string) $response->getContent());
            }
        }
        self::assertSame(0, $this->rowCount('ai_integration'));
    }

    public function testPerVendorShape(): void
    {
        $this->put('anthropic', ['apiKey' => 'sk-ant-api03-' . str_repeat('aB3_-', 20)]);
        $this->put('openai', ['apiKey' => 'sk-proj-' . str_repeat('aB3_-', 30)]);
        $this->put('gemini', ['apiKey' => 'AIza' . str_repeat('aB3_-', 7)]);

        $tooLongForGemini = $this->api('PUT', self::URL . '/gemini', $this->admin(), ['apiKey' => 'AIza' . str_repeat('a', 300)]);
        self::assertSame(422, $tooLongForGemini->getStatusCode());
    }

    public function testRequestBodyOver4KbIs413(): void
    {
        $body = json_encode(['apiKey' => $this->canary, 'model' => str_repeat('m', 5000)], JSON_THROW_ON_ERROR);
        $this->client->request('PUT', self::URL . '/gemini', server: [
            'HTTP_AUTHORIZATION' => 'Bearer ' . $this->admin(),
            'HTTP_X_INSTANCE_ID' => self::INSTANCE_A,
            'CONTENT_TYPE' => 'application/json',
            'CONTENT_LENGTH' => (string) strlen($body),
        ], content: $body);
        $response = $this->client->getResponse();

        self::assertSame(413, $response->getStatusCode());
        self::assertSame(0, $this->rowCount('ai_integration'));
    }

    // --- SR-9 / SR-13: headers, content type, instance header -----------------------------------------------------

    public function testEveryResponseIsNoStore(): void
    {
        $admin = $this->admin();
        $responses = [
            $this->api('GET', self::URL, $admin),
            $this->api('PUT', self::URL . '/gemini', $admin, ['apiKey' => $this->canary]),
            $this->api('PUT', self::URL . '/gemini', $admin, ['apiKey' => 'x']),
            $this->api('PUT', self::URL . '/nope', $admin, []),
            $this->api('GET', self::URL . '/audit', $admin),
            $this->api('DELETE', self::URL . '/gemini', $admin),
            $this->api('GET', self::URL, $this->token('none', ['todos.view'])),
            $this->api('PUT', self::URL . '/gemini', $admin, ['apiKey' => $this->canary], null),
        ];
        $this->client->request('GET', self::URL);
        $responses[] = $this->client->getResponse();

        foreach ($responses as $i => $response) {
            self::assertStringContainsString('no-store', (string) $response->headers->get('Cache-Control'), 'response ' . $i . ' status ' . $response->getStatusCode());
            self::assertSame('no-cache', $response->headers->get('Pragma'), 'response ' . $i);
            self::assertFalse($response->headers->has('ETag'), 'response ' . $i);
        }
    }

    public function testPutRequiresJsonContentTypeAndInstanceHeader(): void
    {
        $auth = 'Bearer ' . $this->admin();
        $server = ['HTTP_AUTHORIZATION' => $auth, 'HTTP_X_INSTANCE_ID' => self::INSTANCE_A];
        $content = json_encode(['apiKey' => $this->canary], JSON_THROW_ON_ERROR);

        foreach (['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data'] as $type) {
            $this->client->request('PUT', self::URL . '/gemini', server: $server + ['CONTENT_TYPE' => $type], content: $content);
            self::assertSame(415, $this->client->getResponse()->getStatusCode(), $type);
        }
        $this->client->request('PUT', self::URL . '/gemini', server: ['HTTP_AUTHORIZATION' => $auth, 'CONTENT_TYPE' => 'application/json'], content: $content);
        $put = $this->client->getResponse();
        self::assertSame(400, $put->getStatusCode());
        $this->client->request('DELETE', self::URL . '/gemini', server: ['HTTP_AUTHORIZATION' => $auth]);
        $delete = $this->client->getResponse();
        self::assertSame(400, $delete->getStatusCode());
        self::assertSame(0, $this->rowCount('ai_integration'));

        // A charset parameter is fine.
        $this->client->request('PUT', self::URL . '/gemini', server: $server + ['CONTENT_TYPE' => 'application/json; charset=utf-8'], content: $content);
        self::assertSame(200, $this->client->getResponse()->getStatusCode());
    }

    // --- SR-3: instance isolation ---------------------------------------------------------------------------------

    public function testInstancesAreIsolated(): void
    {
        $this->put('openai', ['apiKey' => $this->canary, 'model' => 'gpt-a']);
        $adminB = $this->admin('admin-b', self::INSTANCE_B);

        $statusB = $this->json($this->api('GET', self::URL, $adminB, null, self::INSTANCE_B));
        self::assertFalse($statusB['items'][1]['configured']);

        // B's DELETE is a no-op for A.
        self::assertSame(204, $this->api('DELETE', self::URL . '/openai', $adminB, null, self::INSTANCE_B)->getStatusCode());
        self::assertSame(1, $this->rowCount('ai_integration'));

        // B writes its own row, A's row is untouched.
        $otherKey = 'sk-test-' . bin2hex(random_bytes(16));
        $this->put('openai', ['apiKey' => $otherKey, 'model' => 'gpt-b'], $adminB, self::INSTANCE_B);
        self::assertSame(2, $this->rowCount('ai_integration'));
        $statusA = $this->json($this->api('GET', self::URL, $this->admin()))['items'][1];
        self::assertSame('gpt-a', $statusA['model']);
        self::assertSame(substr($this->canary, -4), $statusA['keyLast4']);

        // B's token cannot address A's instance, in any method.
        foreach (['GET' => null, 'PUT' => ['apiKey' => $otherKey], 'DELETE' => null] as $method => $body) {
            $uri = $method === 'GET' ? self::URL : self::URL . '/openai';
            self::assertSame(403, $this->api($method, $uri, $adminB, $body, self::INSTANCE_A)->getStatusCode(), $method);
        }
        self::assertSame('gpt-a', $this->json($this->api('GET', self::URL, $this->admin()))['items'][1]['model']);

        // The audit trail is per instance.
        $auditB = $this->json($this->api('GET', self::URL . '/audit', $adminB, null, self::INSTANCE_B));
        self::assertSame(1, $auditB['pagination']['total']);
        self::assertSame('admin-b', $auditB['items'][0]['actorUserId']);
    }

    public function testDatabaseEnforcesOwnerAndUniqueness(): void
    {
        $this->put('gemini', ['apiKey' => $this->canary]);
        $connection = $this->em()->getConnection();
        $insert = 'INSERT INTO ai_integration (id, instance_id, provider, api_key_encrypted, key_last4, enabled, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, NOW(), NOW())';

        try {
            $connection->executeStatement($insert, ['00000000-0000-4000-8000-000000000002', null, 'gemini', 'v1:x', 'abcd']);
            self::fail('instance_id must be NOT NULL');
        } catch (NotNullConstraintViolationException) {
            $this->addToAssertionCount(1);
        }

        $this->expectException(UniqueConstraintViolationException::class);
        $connection->executeStatement($insert, ['00000000-0000-4000-8000-000000000001', self::INSTANCE_A, 'gemini', 'v1:x', 'abcd']);
    }

    // --- SR-21: physical delete ---------------------------------------------------------------------------------

    public function testDeleteIsPhysicalAndIdempotent(): void
    {
        $this->put('anthropic', ['apiKey' => $this->canary]);

        self::assertSame(204, $this->api('DELETE', self::URL . '/anthropic', $this->admin())->getStatusCode());
        self::assertSame([], $this->dbRows('ai_integration'));
        self::assertSame(204, $this->api('DELETE', self::URL . '/anthropic', $this->admin())->getStatusCode());

        $status = $this->json($this->api('GET', self::URL, $this->admin()));
        self::assertFalse($status['items'][2]['configured']);
        // The entity is not trashable (no soft delete): a deleted secret does not linger in a trash.
        self::assertSame([], array_filter(class_implements(AiIntegration::class) ?: [], static fn (string $i): bool => str_contains($i, 'SoftDeletable')));
    }

    // --- SR-11: audit ---------------------------------------------------------------------------------------------

    public function testEveryChangeIsAuditedWithoutTheKey(): void
    {
        $this->put('gemini', ['apiKey' => $this->canary, 'model' => 'm-1']);
        $this->put('gemini', ['apiKey' => 'sk-test-' . bin2hex(random_bytes(16))]);
        $this->put('gemini', ['enabled' => false]);
        $this->put('gemini', ['enabled' => true]);
        $this->put('gemini', ['model' => 'm-2']);
        $this->put('gemini', ['model' => 'm-2']); // no change: no audit row
        $this->api('DELETE', self::URL . '/gemini', $this->admin());

        $rows = $this->dbRows('ai_integration_audit');
        $actions = array_column($rows, 'action');
        sort($actions);
        self::assertSame(['created', 'deleted', 'disabled', 'enabled', 'key_replaced', 'model_changed'], $actions);
        foreach ($rows as $row) {
            self::assertSame('admin-a', $row['actor_user_id']);
            self::assertSame(self::INSTANCE_A, $row['instance_id']);
            self::assertSame('gemini', $row['provider']);
            self::assertNotEmpty($row['request_id']);
        }
        $this->assertNoSecret(json_encode($rows, JSON_THROW_ON_ERROR), 'audit table');

        $api = $this->json($this->api('GET', self::URL . '/audit?perPage=2', $this->admin()));
        self::assertSame(6, $api['pagination']['total']);
        self::assertCount(2, $api['items']);
        self::assertSame(['id', 'occurredAt', 'actorUserId', 'action', 'provider', 'requestId'], array_keys($api['items'][0]));

        // The `audit` channel carries the same events, never the key.
        $log = $this->newLogLines();
        self::assertSame(6, substr_count($log, 'ai_integration.changed'));
        $this->assertNoSecret($log, 'log');
    }

    public function testAuditNeedsIntegrationsManage(): void
    {
        self::assertSame(403, $this->api('GET', self::URL . '/audit', $this->token('v', self::VIEW))->getStatusCode());
        self::assertSame(200, $this->api('GET', self::URL . '/audit', $this->admin())->getStatusCode());
    }

    public function testDeniedRequestIsLoggedWithoutBody(): void
    {
        $this->api('PUT', self::URL . '/gemini', $this->token('intruder', self::VIEW), ['apiKey' => $this->canary]);

        $log = $this->newLogLines();
        self::assertStringContainsString('ai_integrations.access_denied', $log);
        self::assertStringContainsString('intruder', $log);
        $this->assertNoSecret($log, 'log');
    }

    // --- SR-8: nothing leaks through a failure --------------------------------------------------------------------

    public function testServerFailureDoesNotLeakTheKeyIntoResponseOrLogs(): void
    {
        $connection = $this->em()->getConnection();
        $connection->executeStatement('RENAME TABLE ai_integration_audit TO ai_integration_audit_hidden');
        try {
            $response = $this->api('PUT', self::URL . '/gemini', $this->admin(), ['apiKey' => $this->canary]);
        } finally {
            $connection->executeStatement('RENAME TABLE ai_integration_audit_hidden TO ai_integration_audit');
        }

        self::assertSame(500, $response->getStatusCode());
        $this->assertNoSecret((string) $response->getContent(), 'response');
        self::assertStringContainsString('no-store', (string) $response->headers->get('Cache-Control'));
        $this->assertNoSecret($this->newLogLines(), 'log');
        self::assertSame(0, $this->rowCount('ai_integration'));
    }

    // --- SR-12: limiter --------------------------------------------------------------------------------------------

    public function testWritesAreLimitedPerInstanceAndUserNotPerIp(): void
    {
        $bad = ['apiKey' => 'x']; // 422: the request is rejected, but it still spends a limiter token

        $user1 = $this->admin('limited-1');
        for ($i = 0; $i < 10; ++$i) {
            self::assertSame(422, $this->api('PUT', self::URL . '/gemini', $user1, $bad)->getStatusCode(), 'request ' . $i);
        }
        $limited = $this->api('PUT', self::URL . '/gemini', $user1, $bad);
        self::assertSame(429, $limited->getStatusCode());
        self::assertSame('application/problem+json', $limited->headers->get('Content-Type'));
        self::assertSame('rate_limited', $this->json($limited)['code']);
        self::assertGreaterThan(0, (int) $limited->headers->get('Retry-After'));
        self::assertSame(429, $this->api('DELETE', self::URL . '/gemini', $user1)->getStatusCode());

        // Another user of the same instance has an own budget...
        $user2 = $this->admin('limited-2');
        self::assertSame(422, $this->api('PUT', self::URL . '/gemini', $user2, $bad)->getStatusCode());
        // ...but the instance as a whole is capped (30 per hour: user1 10 + user2 + 19 more here).
        for ($i = 0; $i < 9; ++$i) {
            $this->api('PUT', self::URL . '/gemini', $user2, $bad);
        }
        foreach (['limited-3', 'limited-4'] as $name) {
            $token = $this->admin($name);
            for ($i = 0; $i < 10; ++$i) {
                $this->api('PUT', self::URL . '/gemini', $token, $bad);
            }
        }
        self::assertSame(429, $this->api('PUT', self::URL . '/gemini', $this->admin('limited-5'), $bad)->getStatusCode());

        // Another instance is not affected.
        $other = $this->api('PUT', self::URL . '/gemini', $this->admin('limited-1', self::INSTANCE_B), $bad, self::INSTANCE_B);
        self::assertSame(422, $other->getStatusCode(), (string) $other->getContent());
    }

    /** The documented models equal what the API really returns (OpenAPI parity). */
    public function testResponsesMatchTheOpenApiModels(): void
    {
        /** @var ApiDocGenerator $generator */
        $generator = static::getContainer()->get('nelmio_api_doc.generator.default');
        /** @var array<string, mixed> $spec */
        $spec = json_decode($generator->generate()->toJson(), true, 512, JSON_THROW_ON_ERROR);

        $item = $this->put('gemini', ['apiKey' => $this->canary]);
        self::assertMatchesSchema($spec, 'AiIntegrationView', $item);
        $status = $this->json($this->api('GET', self::URL, $this->admin()));
        self::assertMatchesSchema($spec, 'AiIntegrationListView', $status);
        self::assertMatchesSchema($spec, 'AiIntegrationAuditView', $this->json($this->api('GET', self::URL . '/audit', $this->admin()))['items'][0]);
        self::assertArrayNotHasKey('apiKeyEncrypted', $spec['components']['schemas']['AiIntegrationView']['properties']);
    }

    /** W9R-04: a request the user limiter rejects must not spend the shared instance budget (30/h). */
    public function testUserRejectedRequestsDoNotSpendTheInstanceBudget(): void
    {
        $bad = ['apiKey' => 'x'];
        $noisy = $this->admin('noisy');
        for ($i = 0; $i < 25; ++$i) {
            $this->api('PUT', self::URL . '/gemini', $noisy, $bad); // 10 accepted, 15 rejected by the user limiter
        }
        foreach (['quiet-1', 'quiet-2'] as $name) {
            $token = $this->admin($name);
            for ($i = 0; $i < 10; ++$i) {
                self::assertSame(422, $this->api('PUT', self::URL . '/gemini', $token, $bad)->getStatusCode(), $name . ' request ' . $i);
            }
        }
        // 10 + 10 + 10 = the instance budget, exactly; the next one is limited.
        self::assertSame(429, $this->api('PUT', self::URL . '/gemini', $this->admin('quiet-3'), $bad)->getStatusCode());
    }

    /** W9R-06: the 403 does not reveal the access_control expression or the permission name. */
    public function testForbiddenResponseIsGeneric(): void
    {
        foreach ([['PUT', '/gemini', ['apiKey' => $this->canary]], ['DELETE', '/gemini', null], ['GET', '/audit', null]] as [$method, $suffix, $body]) {
            $response = $this->api($method, self::URL . $suffix, $this->token('mgr', self::VIEW), $body);

            self::assertSame(403, $response->getStatusCode());
            self::assertSame('application/problem+json', $response->headers->get('Content-Type'));
            $content = (string) $response->getContent();
            self::assertSame('Access denied.', $this->json($response)['detail']);
            foreach (['Expression', 'integrations.manage', 'getPermissions', 'user and'] as $leak) {
                self::assertStringNotContainsString($leak, $content, $method . $suffix);
            }
        }
        // The denial still reaches the `security` log channel (W9R-08).
        self::assertStringContainsString('ai_integrations.access_denied', $this->newLogLines());
    }

    public function testStatusReadsAreLimitedPerUser(): void
    {
        $viewer = $this->token('reader', self::VIEW);
        for ($i = 0; $i < 60; ++$i) {
            self::assertSame(200, $this->api('GET', self::URL, $viewer)->getStatusCode());
        }
        self::assertSame(429, $this->api('GET', self::URL, $viewer)->getStatusCode());
    }
}
