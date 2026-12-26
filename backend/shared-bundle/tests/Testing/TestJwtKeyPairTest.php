<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Tests\Testing;

use MyDashboard\Shared\Testing\TestJwtKeyPair;
use PHPUnit\Framework\TestCase;

final class TestJwtKeyPairTest extends TestCase
{
    private string $dir;

    protected function setUp(): void
    {
        $this->dir = sys_get_temp_dir() . '/jwt-pair-' . bin2hex(random_bytes(4));
    }

    protected function tearDown(): void
    {
        foreach (glob($this->dir . '/var/jwt-test/*') ?: [] as $file) {
            unlink($file);
        }
        @rmdir($this->dir . '/var/jwt-test');
        @rmdir($this->dir . '/var');
        @rmdir($this->dir);
    }

    public function testGeneratesAMatchingPairOnceAndExportsEnv(): void
    {
        $keys = TestJwtKeyPair::install($this->dir);
        $first = (string) file_get_contents($keys['private']);

        $again = TestJwtKeyPair::install($this->dir);

        self::assertSame($first, file_get_contents($again['private']), 'existing pair is reused');
        self::assertSame($keys['private'], $_SERVER['JWT_SECRET_KEY']);
        self::assertSame($keys['public'], getenv('JWT_PUBLIC_KEY'));
        self::assertSame('', $_ENV['JWT_PASSPHRASE']);

        $private = openssl_pkey_get_private($first);
        self::assertNotFalse($private);
        self::assertTrue(openssl_sign('payload', $signature, $private, OPENSSL_ALGO_SHA256));
        self::assertSame(1, openssl_verify('payload', $signature, (string) file_get_contents($keys['public']), OPENSSL_ALGO_SHA256));
    }
}
