<?php

declare(strict_types=1);

namespace App\Tests\Ai;

use App\Dto\Input\AiIntegrationInput;
use PHPUnit\Framework\TestCase;

/** The input DTO never reveals the key through var_dump / serialization. */
final class AiIntegrationInputTest extends TestCase
{
    public function testDebugAndSerializationHideTheKey(): void
    {
        $input = new AiIntegrationInput();
        $input->apiKey = 'sk-test-' . bin2hex(random_bytes(10));

        ob_start();
        var_dump($input);
        $dump = (string) ob_get_clean();

        self::assertStringNotContainsString($input->apiKey, $dump);
        self::assertStringContainsString('[redacted]', $dump);
        $this->expectException(\LogicException::class);
        serialize($input);
    }
}
