<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Live;

/**
 * Compact JWS (RFC 7515) with ES256 for the Mercure hub tokens (L2, SR-L04, SR-L14, SR-L21).
 *
 * Plain ext-openssl, no JWT library: the hub tokens use a key pair of their own (never the access-JWT RSA key), and
 * the only operation needed is signing. The header is fixed: `alg: ES256`, `typ: at+jwt` (Mercure 1.x), `kid` = the
 * RFC 7638 JWK thumbprint of the public key. Never logs or exposes the key, the token or the claims.
 */
final class Es256JwtSigner
{
    private ?\OpenSSLAsymmetricKey $key = null;
    private ?string $kid = null;

    /** @param string $keyFile PEM file with an EC P-256 private key (unencrypted, readable only by the service) */
    public function __construct(private readonly string $keyFile)
    {
    }

    /** @param array<string, mixed> $claims */
    public function sign(array $claims): string
    {
        $key = $this->key();
        $header = ['alg' => 'ES256', 'typ' => 'at+jwt', 'kid' => $this->kid()];
        $input = self::b64u(self::json($header)) . '.' . self::b64u(self::json($claims));

        if (!openssl_sign($input, $der, $key, OPENSSL_ALGO_SHA256)) {
            throw new \RuntimeException('Cannot sign the hub token.');
        }

        return $input . '.' . self::b64u(self::derToJose($der));
    }

    /** RFC 7638 thumbprint of the public key (base64url SHA-256 of the canonical JWK). */
    public function kid(): string
    {
        if ($this->kid !== null) {
            return $this->kid;
        }
        $details = openssl_pkey_get_details($this->key());
        if (!is_array($details) || !isset($details['ec']['x'], $details['ec']['y'])) {
            throw new \RuntimeException('The hub signing key is not an EC key.');
        }
        $jwk = sprintf(
            '{"crv":"P-256","kty":"EC","x":"%s","y":"%s"}',
            self::b64u(str_pad($details['ec']['x'], 32, "\0", STR_PAD_LEFT)),
            self::b64u(str_pad($details['ec']['y'], 32, "\0", STR_PAD_LEFT)),
        );

        return $this->kid = self::b64u(hash('sha256', $jwk, true));
    }

    private function key(): \OpenSSLAsymmetricKey
    {
        if ($this->key !== null) {
            return $this->key;
        }
        if ($this->keyFile === '' || !is_file($this->keyFile) || !is_readable($this->keyFile)) {
            throw new \RuntimeException('The hub signing key is not configured or not readable.');
        }
        $key = openssl_pkey_get_private((string) file_get_contents($this->keyFile));
        if ($key === false) {
            throw new \RuntimeException('The hub signing key cannot be read.');
        }
        $details = openssl_pkey_get_details($key);
        $isP256 = is_array($details)
            && ($details['type'] ?? null) === OPENSSL_KEYTYPE_EC
            && ($details['ec']['curve_name'] ?? null) === 'prime256v1';
        if (!$isP256) {
            throw new \RuntimeException('The hub signing key must be an EC P-256 key (ES256).');
        }

        return $this->key = $key;
    }

    /** DER `SEQUENCE { INTEGER r, INTEGER s }` from openssl_sign -> raw 64-byte `r || s` (RFC 7518 3.4). */
    private static function derToJose(string $der): string
    {
        $offset = 0;
        if (ord($der[$offset++]) !== 0x30) {
            throw new \RuntimeException('Unexpected ECDSA signature encoding.');
        }
        // A P-256 signature is at most 72 bytes, so the SEQUENCE length is always in the short form.
        if (ord($der[$offset++]) !== strlen($der) - 2) {
            throw new \RuntimeException('Unexpected ECDSA signature encoding.');
        }
        $parts = [];
        for ($i = 0; $i < 2; ++$i) {
            if (ord($der[$offset++]) !== 0x02) {
                throw new \RuntimeException('Unexpected ECDSA signature encoding.');
            }
            $intLength = ord($der[$offset++]);
            $int = ltrim(substr($der, $offset, $intLength), "\0");
            $offset += $intLength;
            if (strlen($int) > 32) {
                throw new \RuntimeException('Unexpected ECDSA signature length.');
            }
            $parts[] = str_pad($int, 32, "\0", STR_PAD_LEFT);
        }

        return $parts[0] . $parts[1];
    }

    /** @param array<string, mixed> $data */
    private static function json(array $data): string
    {
        return json_encode($data, JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES);
    }

    private static function b64u(string $data): string
    {
        return rtrim(strtr(base64_encode($data), '+/', '-_'), '=');
    }
}
