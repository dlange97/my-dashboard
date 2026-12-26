<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Testing;

/**
 * Throw-away ES256 (EC P-256) key pairs for the Mercure hub tokens in test suites (generated on first use into
 * var/mercure-test, never committed), like TestJwtKeyPair. Points MERCURE_SUBSCRIBER_KEY / MERCURE_PUBLISHER_KEY
 * at them, so tests never read the service keys. Call from tests/bootstrap.php.
 */
final class TestMercureKeyPair
{
    public const ROLES = ['subscriber' => 'MERCURE_SUBSCRIBER_KEY', 'publisher' => 'MERCURE_PUBLISHER_KEY'];

    /** @return array<string, array{private: string, public: string}> keyed by role */
    public static function install(string $projectDir): array
    {
        $dir = $projectDir . '/var/mercure-test';
        $result = [];
        foreach (self::ROLES as $role => $env) {
            $keys = ['private' => $dir . '/' . $role . '.key', 'public' => $dir . '/' . $role . '.pub'];
            if (!is_file($keys['private']) || !is_file($keys['public'])) {
                self::generate($dir, $keys);
            }
            $_SERVER[$env] = $keys['private'];
            $_ENV[$env] = $keys['private'];
            putenv($env . '=' . $keys['private']);
            $result[$role] = $keys;
        }

        return $result;
    }

    /** @param array{private: string, public: string} $keys */
    private static function generate(string $dir, array $keys): void
    {
        if (!is_dir($dir) && !mkdir($dir, 0700, true) && !is_dir($dir)) {
            throw new \RuntimeException(sprintf('Cannot create %s.', $dir));
        }

        $key = openssl_pkey_new(['private_key_type' => OPENSSL_KEYTYPE_EC, 'curve_name' => 'prime256v1']);
        if ($key === false || !openssl_pkey_export($key, $privatePem)) {
            throw new \RuntimeException('Cannot generate the test Mercure key pair: ' . (string) openssl_error_string());
        }
        $details = openssl_pkey_get_details($key);
        if ($details === false) {
            throw new \RuntimeException('Cannot read the test Mercure public key.');
        }

        foreach (['private' => $privatePem, 'public' => (string) $details['key']] as $type => $pem) {
            $tmp = $keys[$type] . '.' . bin2hex(random_bytes(4));
            file_put_contents($tmp, $pem);
            chmod($tmp, 0600);
            rename($tmp, $keys[$type]);
        }
    }
}
