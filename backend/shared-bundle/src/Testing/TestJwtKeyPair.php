<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Testing;

/**
 * Throw-away RSA key pair for test suites (generated on first use into var/, never committed).
 *
 * Tests sign JWTs themselves; with their own pair they need neither the auth-service private key
 * (which only auth-service holds) nor a key-generation step in CI. Call from tests/bootstrap.php.
 */
final class TestJwtKeyPair
{
    /**
     * Generates the pair if missing and points JWT_SECRET_KEY / JWT_PUBLIC_KEY / JWT_PASSPHRASE at it.
     *
     * @return array{private: string, public: string}
     */
    public static function install(string $projectDir): array
    {
        $dir = $projectDir . '/var/jwt-test';
        $keys = ['private' => $dir . '/private.pem', 'public' => $dir . '/public.pem'];

        if (!is_file($keys['private']) || !is_file($keys['public'])) {
            self::generate($dir, $keys);
        }

        self::setEnv('JWT_SECRET_KEY', $keys['private']);
        self::setEnv('JWT_PUBLIC_KEY', $keys['public']);
        self::setEnv('JWT_PASSPHRASE', '');

        return $keys;
    }

    /** @param array{private: string, public: string} $keys */
    private static function generate(string $dir, array $keys): void
    {
        if (!is_dir($dir) && !mkdir($dir, 0700, true) && !is_dir($dir)) {
            throw new \RuntimeException(sprintf('Cannot create %s.', $dir));
        }

        $key = openssl_pkey_new(['private_key_bits' => 2048, 'private_key_type' => OPENSSL_KEYTYPE_RSA]);
        if ($key === false || !openssl_pkey_export($key, $privatePem)) {
            throw new \RuntimeException('Cannot generate the test JWT key pair: ' . (string) openssl_error_string());
        }

        $details = openssl_pkey_get_details($key);
        if ($details === false) {
            throw new \RuntimeException('Cannot read the test JWT public key.');
        }

        // Write to temp files first: parallel test runs must never read a half-written key.
        foreach (['private' => $privatePem, 'public' => (string) $details['key']] as $type => $pem) {
            $tmp = $keys[$type] . '.' . bin2hex(random_bytes(4));
            file_put_contents($tmp, $pem);
            chmod($tmp, 0600);
            rename($tmp, $keys[$type]);
        }
    }

    private static function setEnv(string $name, string $value): void
    {
        $_SERVER[$name] = $value;
        $_ENV[$name] = $value;
        putenv($name . '=' . $value);
    }
}
