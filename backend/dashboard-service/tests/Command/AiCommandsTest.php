<?php

declare(strict_types=1);

namespace App\Tests\Command;

use App\Ai\AiProvider;
use App\Ai\Crypto\AiKeyCipher;
use App\Ai\Crypto\KeyringLoader;
use Doctrine\DBAL\Connection;
use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Console\Tester\CommandTester;

/** W9: key rotation (app:ai-keys:reencrypt / status), audit retention, instance clean up (SR-6, SR-11, SR-21). */
final class AiCommandsTest extends KernelTestCase
{
    private const INSTANCE = '11111111-1111-4111-8111-111111111111';
    private string $dir;
    private string $original;

    protected function setUp(): void
    {
        $this->original = (string) ($_SERVER['AI_KEYS_ENCRYPTION_KEY_FILE'] ?? '');
        $this->dir = sys_get_temp_dir() . '/ai-cmd-' . bin2hex(random_bytes(6));
        mkdir($this->dir, 0o700);
    }

    protected function tearDown(): void
    {
        $this->useKeyFile($this->original);
        foreach (glob($this->dir . '/*') ?: [] as $file) {
            unlink($file);
        }
        rmdir($this->dir);
        parent::tearDown();
    }

    private function useKeyFile(string $path): void
    {
        $_SERVER['AI_KEYS_ENCRYPTION_KEY_FILE'] = $_ENV['AI_KEYS_ENCRYPTION_KEY_FILE'] = $path;
        putenv('AI_KEYS_ENCRYPTION_KEY_FILE=' . $path);
    }

    /** @param array<string, mixed> $input */
    private function exec(string $command, array $input = []): CommandTester
    {
        self::bootKernel();
        $tester = new CommandTester((new Application(self::$kernel))->find($command));
        $tester->execute($input);

        return $tester;
    }

    private function connection(): Connection
    {
        self::bootKernel();

        return self::getContainer()->get(Connection::class);
    }

    private function clean(): void
    {
        $this->connection()->executeStatement('DELETE FROM ai_integration_audit');
        $this->connection()->executeStatement('DELETE FROM ai_integration');
    }

    private function insert(string $stored, AiProvider $provider, string $id): void
    {
        $this->connection()->executeStatement(
            'INSERT INTO ai_integration (id, instance_id, provider, api_key_encrypted, key_last4, enabled, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, NOW(), NOW())',
            [$id, self::INSTANCE, $provider->value, $stored, 'abcd'],
        );
    }

    public function testReencryptMovesRowsToTheCurrentVersionIdempotently(): void
    {
        $v1 = base64_encode(random_bytes(32));
        $file = $this->dir . '/key';
        $this->useKeyFile($file);
        file_put_contents($file, $v1);
        self::bootKernel();
        $this->clean();

        $secret = 'sk-test-' . bin2hex(random_bytes(12));
        $cipher = new AiKeyCipher(new KeyringLoader($file));
        $this->insert($cipher->encrypt($secret, self::INSTANCE, AiProvider::OpenAi), AiProvider::OpenAi, '00000000-0000-4000-8000-0000000000a1');
        $this->insert($cipher->encrypt($secret, self::INSTANCE, AiProvider::Gemini), AiProvider::Gemini, '00000000-0000-4000-8000-0000000000a2');

        file_put_contents($file, json_encode(['current' => 'v2', 'keys' => ['v1' => $v1, 'v2' => base64_encode(random_bytes(32))]], JSON_THROW_ON_ERROR));
        $status = $this->exec('app:ai-keys:status');
        self::assertStringContainsString('v1, v2', $status->getDisplay());

        $dry = $this->exec('app:ai-keys:reencrypt', ['--dry-run' => true]);
        self::assertSame(0, $dry->getStatusCode());
        self::assertSame(2, (int) $this->connection()->fetchOne("SELECT COUNT(*) FROM ai_integration WHERE api_key_encrypted LIKE 'v1:%'"));

        $run = $this->exec('app:ai-keys:reencrypt');
        self::assertSame(0, $run->getStatusCode(), $run->getDisplay());
        self::assertSame(0, (int) $this->connection()->fetchOne("SELECT COUNT(*) FROM ai_integration WHERE api_key_encrypted LIKE 'v1:%'"));
        self::assertSame(2, (int) $this->connection()->fetchOne("SELECT COUNT(*) FROM ai_integration WHERE api_key_encrypted LIKE 'v2:%'"));
        self::assertStringNotContainsString($secret, $run->getDisplay());

        $again = $this->exec('app:ai-keys:reencrypt');
        self::assertStringContainsString('Re-encrypted: 0', $again->getDisplay());

        // Still decrypts, in its own context.
        $stored = (string) $this->connection()->fetchOne("SELECT api_key_encrypted FROM ai_integration WHERE provider = 'openai'");
        self::assertSame($secret, (new AiKeyCipher(new KeyringLoader($file)))->decrypt($stored, self::INSTANCE, AiProvider::OpenAi));
        $this->clean();
    }

    public function testReencryptReportsRowsItCannotReadAndFailsWithoutKey(): void
    {
        $file = $this->dir . '/key';
        $this->useKeyFile($file);
        file_put_contents($file, base64_encode(random_bytes(32)));
        self::bootKernel();
        $this->clean();
        $this->insert('v1:' . base64_encode(random_bytes(60)), AiProvider::Anthropic, '00000000-0000-4000-8000-0000000000b1');
        file_put_contents($file, json_encode(['current' => 'v2', 'keys' => ['v2' => base64_encode(random_bytes(32))]], JSON_THROW_ON_ERROR));

        $run = $this->exec('app:ai-keys:reencrypt');
        self::assertSame(1, $run->getStatusCode());
        self::assertStringContainsString('00000000-0000-4000-8000-0000000000b1', $run->getDisplay());

        unlink($file);
        self::assertSame(1, $this->exec('app:ai-keys:reencrypt')->getStatusCode());
        self::assertSame(1, $this->exec('app:ai-keys:status')->getStatusCode());
        $this->clean();
    }

    public function testAuditPurgeKeepsTwelveMonths(): void
    {
        self::bootKernel();
        $this->clean();
        $insert = 'INSERT INTO ai_integration_audit (id, occurred_at, instance_id, actor_user_id, action, provider) VALUES (?, ?, ?, ?, ?, ?)';
        $this->connection()->executeStatement($insert, ['00000000-0000-4000-8000-0000000000c1', (new \DateTimeImmutable('-13 months'))->format('Y-m-d H:i:s'), self::INSTANCE, 'u', 'created', 'gemini']);
        $this->connection()->executeStatement($insert, ['00000000-0000-4000-8000-0000000000c2', (new \DateTimeImmutable('-11 months'))->format('Y-m-d H:i:s'), self::INSTANCE, 'u', 'created', 'gemini']);

        $dry = $this->exec('app:ai-audit:purge', ['--dry-run' => true]);
        self::assertStringContainsString('1 audit rows', $dry->getDisplay());
        self::assertSame(2, (int) $this->connection()->fetchOne('SELECT COUNT(*) FROM ai_integration_audit'));

        self::assertSame(0, $this->exec('app:ai-audit:purge')->getStatusCode());
        self::assertSame(['00000000-0000-4000-8000-0000000000c2'], $this->connection()->fetchFirstColumn('SELECT id FROM ai_integration_audit'));
        self::assertSame(1, $this->exec('app:ai-audit:purge', ['--months' => 'x'])->getStatusCode());
        $this->clean();
    }

    public function testPurgeInstanceDeletesKeysAndLeavesAuditRows(): void
    {
        self::bootKernel();
        $this->clean();
        $this->insert('v1:x', AiProvider::Gemini, '00000000-0000-4000-8000-0000000000d1');
        $this->insert('v1:y', AiProvider::OpenAi, '00000000-0000-4000-8000-0000000000d2');

        self::assertSame(1, $this->exec('app:ai-integrations:purge-instance', ['instanceId' => 'not-a-uuid'])->getStatusCode());
        self::assertSame(2, (int) $this->connection()->fetchOne('SELECT COUNT(*) FROM ai_integration'));

        self::assertSame(0, $this->exec('app:ai-integrations:purge-instance', ['instanceId' => self::INSTANCE])->getStatusCode());
        self::assertSame(0, (int) $this->connection()->fetchOne('SELECT COUNT(*) FROM ai_integration'));
        self::assertSame(2, (int) $this->connection()->fetchOne("SELECT COUNT(*) FROM ai_integration_audit WHERE action = 'deleted' AND actor_user_id = 'system'"));
        $this->clean();
    }
}
