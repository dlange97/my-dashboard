<?php

declare(strict_types=1);

namespace App\Tests\Logging;

use App\Logging\SecretMaskingProcessor;
use Monolog\Level;
use Monolog\LogRecord;
use PHPUnit\Framework\TestCase;

final class SecretMaskingProcessorTest extends TestCase
{
    public function testSecretsAreMaskedInMessageContextAndExtra(): void
    {
        $canary = 'sk-test-' . bin2hex(random_bytes(10));
        $gemini = 'AIza' . bin2hex(random_bytes(16));
        $cipher = 'v1:' . base64_encode(random_bytes(60));
        $record = new LogRecord(
            new \DateTimeImmutable(),
            'app',
            Level::Error,
            'failed with ' . $canary,
            ['apiKey' => $canary, 'nested' => ['note' => $gemini, 'Authorization' => 'Bearer x'], 'stored' => $cipher, 'user' => 'u-1', 'enabled' => true],
            ['password' => 'p'],
        );

        $masked = (new SecretMaskingProcessor())($record);
        $dump = json_encode([$masked->message, $masked->context, $masked->extra], JSON_THROW_ON_ERROR);

        foreach ([$canary, $gemini, $cipher, 'Bearer x'] as $secret) {
            self::assertStringNotContainsString($secret, $dump);
        }
        self::assertSame('u-1', $masked->context['user']);
        self::assertTrue($masked->context['enabled']);
    }
}
