<?php

declare(strict_types=1);

namespace App\Ai\Crypto;

use App\Ai\AiProvider;

/**
 * AEAD encryption of the vendor API keys at rest (SR-4/SR-6/SR-20): XChaCha20-Poly1305 (libsodium), a random 24 byte
 * nonce per encryption, additional data `instance_id|provider` (a row copied to another instance or vendor does not
 * decrypt). Stored form: `v<N>:<base64(nonce || ciphertext)>`, where `v<N>` names the keyring key.
 *
 * Plain text keys are wiped (sodium_memzero) after use. Parameters carry #[\SensitiveParameter]: they are replaced in
 * stack traces. Nothing here logs; exceptions carry no data.
 */
final class AiKeyCipher
{
    private const FORMAT = '/^(v[1-9][0-9]{0,2}):([A-Za-z0-9+\/]+={0,2})$/D';

    public function __construct(private readonly KeyringLoader $loader)
    {
    }

    public function isAvailable(): bool
    {
        return $this->loader->isAvailable();
    }

    /** @throws AiKeysUnavailableException */
    public function assertAvailable(): void
    {
        $this->loader->load()->wipe();
    }

    /** @throws AiKeysUnavailableException */
    public function encrypt(#[\SensitiveParameter] string $plain, string $instanceId, AiProvider $provider): string
    {
        $ring = $this->loader->load();
        try {
            return $this->encryptWith($ring, $plain, $instanceId, $provider);
        } finally {
            $ring->wipe();
        }
    }

    /**
     * Returns the plain key: the CALLER must sodium_memzero() it after use and must not log or cache it.
     *
     * @throws AiKeysUnavailableException
     * @throws AiKeyDecryptionException
     */
    public function decrypt(string $stored, string $instanceId, AiProvider $provider): string
    {
        $ring = $this->loader->load();
        try {
            return $this->decryptWith($ring, $stored, $instanceId, $provider);
        } finally {
            $ring->wipe();
        }
    }

    /**
     * Re-encrypts with the current key version (rotation, app:ai-keys:reencrypt).
     *
     * @throws AiKeysUnavailableException
     * @throws AiKeyDecryptionException
     */
    public function reencrypt(string $stored, string $instanceId, AiProvider $provider): string
    {
        $ring = $this->loader->load();
        $plain = '';
        try {
            $plain = $this->decryptWith($ring, $stored, $instanceId, $provider);

            return $this->encryptWith($ring, $plain, $instanceId, $provider);
        } finally {
            sodium_memzero($plain);
            $ring->wipe();
        }
    }

    /** Key version named by a stored value, or null when the format is not recognized. */
    public static function versionOf(string $stored): ?string
    {
        return preg_match(self::FORMAT, $stored, $m) === 1 ? $m[1] : null;
    }

    private function encryptWith(Keyring $ring, #[\SensitiveParameter] string $plain, string $instanceId, AiProvider $provider): string
    {
        $version = $ring->currentVersion();
        $key = $ring->key($version);
        $nonce = random_bytes(SODIUM_CRYPTO_AEAD_XCHACHA20POLY1305_IETF_NPUBBYTES);
        try {
            $cipher = sodium_crypto_aead_xchacha20poly1305_ietf_encrypt($plain, self::context($instanceId, $provider), $nonce, $key);
        } finally {
            sodium_memzero($key);
        }

        return $version . ':' . base64_encode($nonce . $cipher);
    }

    private function decryptWith(Keyring $ring, string $stored, string $instanceId, AiProvider $provider): string
    {
        if (preg_match(self::FORMAT, $stored, $m) !== 1 || !$ring->has($m[1])) {
            throw new AiKeyDecryptionException();
        }
        $raw = base64_decode($m[2], true);
        $nonceLength = SODIUM_CRYPTO_AEAD_XCHACHA20POLY1305_IETF_NPUBBYTES;
        if ($raw === false || strlen($raw) <= $nonceLength + SODIUM_CRYPTO_AEAD_XCHACHA20POLY1305_IETF_ABYTES - 1) {
            throw new AiKeyDecryptionException();
        }

        $key = $ring->key($m[1]);
        try {
            $plain = sodium_crypto_aead_xchacha20poly1305_ietf_decrypt(
                substr($raw, $nonceLength),
                self::context($instanceId, $provider),
                substr($raw, 0, $nonceLength),
                $key,
            );
        } finally {
            sodium_memzero($key);
        }
        if ($plain === false) {
            throw new AiKeyDecryptionException();
        }

        return $plain;
    }

    private static function context(string $instanceId, AiProvider $provider): string
    {
        return $instanceId . '|' . $provider->value;
    }
}
