<?php

declare(strict_types=1);

namespace App\Tests\Ai;

use App\Ai\AiProvider;
use App\Ai\Crypto\AiKeyCipher;
use App\Ai\Crypto\AiKeyDecryptionException;
use App\Ai\Crypto\AiKeysUnavailableException;
use App\Ai\Crypto\KeyringLoader;
use PHPUnit\Framework\TestCase;

/** W9 (SR-4, SR-6, SR-20): AEAD round trip, wrong key / context, tampering, rotation, missing key. */
final class AiKeyCipherTest extends TestCase
{
    private const INSTANCE = '11111111-1111-4111-8111-111111111111';
    private string $dir;
    private string $keyFile;

    protected function setUp(): void
    {
        $this->dir = sys_get_temp_dir() . '/ai-cipher-' . bin2hex(random_bytes(6));
        mkdir($this->dir, 0o700);
        $this->keyFile = $this->dir . '/key';
    }

    protected function tearDown(): void
    {
        foreach (glob($this->dir . '/*') ?: [] as $file) {
            unlink($file);
        }
        rmdir($this->dir);
    }

    private function write(string $content): void
    {
        file_put_contents($this->keyFile, $content);
    }

    private static function key(): string
    {
        return base64_encode(random_bytes(32));
    }

    private function cipher(): AiKeyCipher
    {
        return new AiKeyCipher(new KeyringLoader($this->keyFile));
    }

    public function testRoundTripAndVersionPrefix(): void
    {
        $this->write(self::key());
        $secret = 'sk-test-' . bin2hex(random_bytes(12));

        $stored = $this->cipher()->encrypt($secret, self::INSTANCE, AiProvider::OpenAi);

        self::assertStringStartsWith('v1:', $stored);
        self::assertSame('v1', AiKeyCipher::versionOf($stored));
        self::assertStringNotContainsString($secret, $stored);
        self::assertSame($secret, $this->cipher()->decrypt($stored, self::INSTANCE, AiProvider::OpenAi));
    }

    public function testEveryEncryptionUsesAFreshNonce(): void
    {
        $this->write(self::key());
        $secret = 'sk-test-' . bin2hex(random_bytes(12));

        self::assertNotSame(
            $this->cipher()->encrypt($secret, self::INSTANCE, AiProvider::Gemini),
            $this->cipher()->encrypt($secret, self::INSTANCE, AiProvider::Gemini),
        );
    }

    public function testWrongKeyCannotDecrypt(): void
    {
        $this->write(self::key());
        $stored = $this->cipher()->encrypt('sk-test-' . bin2hex(random_bytes(12)), self::INSTANCE, AiProvider::OpenAi);

        $this->write(self::key());
        $this->expectException(AiKeyDecryptionException::class);
        $this->cipher()->decrypt($stored, self::INSTANCE, AiProvider::OpenAi);
    }

    /** SR-20: the ciphertext is bound to `instance_id|provider`. */
    public function testCiphertextIsBoundToInstanceAndProvider(): void
    {
        $this->write(self::key());
        $stored = $this->cipher()->encrypt('sk-test-' . bin2hex(random_bytes(12)), self::INSTANCE, AiProvider::OpenAi);

        foreach ([[self::INSTANCE, AiProvider::Anthropic], ['22222222-2222-4222-8222-222222222222', AiProvider::OpenAi]] as [$instance, $provider]) {
            try {
                $this->cipher()->decrypt($stored, $instance, $provider);
                self::fail('A copied ciphertext must not decrypt in another context.');
            } catch (AiKeyDecryptionException) {
                $this->addToAssertionCount(1);
            }
        }
    }

    public function testTamperedOrMalformedCiphertextIsRejected(): void
    {
        $this->write(self::key());
        $stored = $this->cipher()->encrypt('sk-test-' . bin2hex(random_bytes(12)), self::INSTANCE, AiProvider::OpenAi);
        $raw = base64_decode(substr($stored, 3), true);
        self::assertIsString($raw);
        $raw[strlen($raw) - 1] = $raw[strlen($raw) - 1] ^ "\x01";

        foreach (['v1:' . base64_encode($raw), 'v1:', 'v1:AAAA', 'plain-text', '', 'v9:' . substr($stored, 3), 'v1:' . substr($stored, 3) . '!'] as $bad) {
            try {
                $this->cipher()->decrypt($bad, self::INSTANCE, AiProvider::OpenAi);
                self::fail('Tampered data must not decrypt.');
            } catch (AiKeyDecryptionException $e) {
                self::assertSame('Stored AI key cannot be decrypted.', $e->getMessage());
            }
        }
    }

    public function testMissingOrInvalidKeyMeansUnavailable(): void
    {
        $cipher = $this->cipher();
        self::assertFalse($cipher->isAvailable());
        try {
            $cipher->encrypt('sk-test-' . bin2hex(random_bytes(12)), self::INSTANCE, AiProvider::OpenAi);
            self::fail('No key: no encryption.');
        } catch (AiKeysUnavailableException $e) {
            self::assertSame(AiKeysUnavailableException::REASON_MISSING, $e->reason());
        }

        foreach (['', '   ', 'not-base64!!', base64_encode('short'), '{"current":"v1"}', '{"current":"v2","keys":{"v1":"' . self::key() . '"}}', '{"current":"v1","keys":{"x":"' . self::key() . '"}}', '{broken'] as $content) {
            $this->write($content);
            self::assertFalse($this->cipher()->isAvailable(), $content);
        }
    }

    public function testKeyringRotationReadsOldVersionsAndWritesCurrent(): void
    {
        $v1 = self::key();
        $this->write($v1);
        $secret = 'sk-test-' . bin2hex(random_bytes(12));
        $old = $this->cipher()->encrypt($secret, self::INSTANCE, AiProvider::Anthropic);

        // Step 1-3 of the runbook: v2 added, current switched.
        $this->write(json_encode(['current' => 'v2', 'keys' => ['v1' => $v1, 'v2' => self::key()]], JSON_THROW_ON_ERROR));
        $cipher = $this->cipher();
        self::assertSame($secret, $cipher->decrypt($old, self::INSTANCE, AiProvider::Anthropic));
        self::assertStringStartsWith('v2:', $cipher->encrypt($secret, self::INSTANCE, AiProvider::Anthropic));

        $moved = $cipher->reencrypt($old, self::INSTANCE, AiProvider::Anthropic);
        self::assertStringStartsWith('v2:', $moved);
        self::assertSame($secret, $cipher->decrypt($moved, self::INSTANCE, AiProvider::Anthropic));

        // v1 removed from the keyring: rows that still use it are not readable (a controlled error, no crash).
        $this->write(json_encode(['current' => 'v2', 'keys' => ['v2' => self::key()]], JSON_THROW_ON_ERROR));
        $this->expectException(AiKeyDecryptionException::class);
        $this->cipher()->decrypt($old, self::INSTANCE, AiProvider::Anthropic);
    }

    public function testKeyringCannotBeExportedAndWipeEmptiesIt(): void
    {
        $this->write(self::key());
        $ring = (new KeyringLoader($this->keyFile))->load();
        $keys = new \ReflectionProperty($ring, 'keys');
        self::assertCount(1, $keys->getValue($ring));

        $ring->wipe();
        self::assertSame([], $keys->getValue($ring));
        self::assertFalse($ring->has('v1'));

        $this->expectException(\LogicException::class);
        \Closure::fromCallable([\App\Ai\Crypto\Keyring::class, '__set_state'])(['current' => 'v1', 'keys' => []]);
    }

    public function testKeyringDoesNotExposeKeyMaterial(): void
    {
        $this->write(self::key());
        $ring = (new KeyringLoader($this->keyFile))->load();

        self::assertStringNotContainsString(base64_encode($ring->key('v1')), print_r($ring, true));
        $this->expectException(\LogicException::class);
        serialize($ring);
    }
}
