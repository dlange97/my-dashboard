<?php

declare(strict_types=1);

namespace App\Ai\Crypto;

use Symfony\Component\DependencyInjection\Attribute\Autowire;

/**
 * Reads the keyring from the compose secret FILE (`/run/secrets/AI_KEYS_ENCRYPTION_KEY`), never from an environment
 * variable that carries the key itself (SR-5). The file holds either
 *   - one base64 encoded 32 byte key (treated as version `v1`), or
 *   - a JSON keyring `{"current":"v2","keys":{"v1":"<base64>","v2":"<base64>"}}` (rotation, SR-6).
 * The file is read on every load (no caching of key material in the process); nothing from it ever ends up in a message.
 */
final class KeyringLoader
{
    private const VERSION_PATTERN = '/^v[1-9][0-9]{0,2}$/D';

    public function __construct(
        #[Autowire('%env(string:AI_KEYS_ENCRYPTION_KEY_FILE)%')]
        private readonly string $keyFile,
    ) {
    }

    /** @throws AiKeysUnavailableException */
    public function load(): Keyring
    {
        if ($this->keyFile === '' || !is_file($this->keyFile) || !is_readable($this->keyFile)) {
            throw AiKeysUnavailableException::missing();
        }
        $raw = @file_get_contents($this->keyFile);
        if ($raw === false) {
            throw AiKeysUnavailableException::missing();
        }

        try {
            return $this->parse(trim($raw));
        } finally {
            sodium_memzero($raw);
        }
    }

    public function isAvailable(): bool
    {
        try {
            $this->load()->wipe();

            return true;
        } catch (AiKeysUnavailableException) {
            return false;
        }
    }

    private function parse(string $content): Keyring
    {
        if ($content === '') {
            throw AiKeysUnavailableException::missing();
        }

        if ($content[0] !== '{') {
            return new Keyring('v1', ['v1' => $this->decodeKey($content)]);
        }

        try {
            $data = json_decode($content, true, 8, JSON_THROW_ON_ERROR);
        } catch (\JsonException) {
            throw AiKeysUnavailableException::invalid();
        }
        if (!is_array($data) || !is_string($data['current'] ?? null) || !is_array($data['keys'] ?? null) || $data['keys'] === []) {
            throw AiKeysUnavailableException::invalid();
        }

        $keys = [];
        try {
            foreach ($data['keys'] as $version => $encoded) {
                if (!is_string($version) || preg_match(self::VERSION_PATTERN, $version) !== 1 || !is_string($encoded)) {
                    throw AiKeysUnavailableException::invalid();
                }
                $keys[$version] = $this->decodeKey($encoded);
            }
            if (!isset($keys[$data['current']])) {
                throw AiKeysUnavailableException::invalid();
            }
        } catch (AiKeysUnavailableException $e) {
            foreach ($keys as $key) {
                sodium_memzero($key);
            }
            throw $e;
        }

        return new Keyring($data['current'], $keys);
    }

    private function decodeKey(string $encoded): string
    {
        $key = base64_decode(trim($encoded), true);
        if ($key === false || strlen($key) !== SODIUM_CRYPTO_AEAD_XCHACHA20POLY1305_IETF_KEYBYTES) {
            throw AiKeysUnavailableException::invalid();
        }

        return $key;
    }
}
