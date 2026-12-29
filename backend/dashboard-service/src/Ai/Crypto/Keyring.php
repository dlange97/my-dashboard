<?php

declare(strict_types=1);

namespace App\Ai\Crypto;

/**
 * Versioned set of encryption keys (SR-6). Holds binary key material: call wipe() when done. Never serialized,
 * never dumped.
 */
final class Keyring
{
    /** @param array<string, string> $keys version (v1, v2...) => 32 raw bytes */
    public function __construct(private string $current, private array $keys)
    {
    }

    public function currentVersion(): string
    {
        return $this->current;
    }

    /** @return list<string> */
    public function versions(): array
    {
        return array_keys($this->keys);
    }

    public function has(string $version): bool
    {
        return isset($this->keys[$version]);
    }

    public function key(string $version): string
    {
        return $this->keys[$version] ?? throw new AiKeyDecryptionException();
    }

    /**
     * Zeroes the key material held HERE (by reference, element by element). Best effort only: PHP strings are
     * copy-on-write, so a copy a caller obtained from key() is a separate buffer that this cannot reach; the callers
     * zero their copies themselves. Reading process memory is out of the threat model's reach for the application.
     */
    public function wipe(): void
    {
        foreach (array_keys($this->keys) as $version) {
            sodium_memzero($this->keys[$version]);
        }
        $this->keys = [];
    }

    /** @param array<string, mixed> $properties */
    public static function __set_state(array $properties): never
    {
        throw new \LogicException('A keyring must never be exported.');
    }

    /** @return array<string, mixed> */
    public function __debugInfo(): array
    {
        return ['current' => $this->current, 'versions' => $this->versions()];
    }

    public function __serialize(): array
    {
        throw new \LogicException('A keyring must never be serialized.');
    }
}
