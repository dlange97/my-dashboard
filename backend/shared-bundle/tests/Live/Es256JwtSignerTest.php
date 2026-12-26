<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Tests\Live;

use MyDashboard\Shared\Live\Es256JwtSigner;
use PHPUnit\Framework\TestCase;

final class Es256JwtSignerTest extends TestCase
{
    private string $dir;

    protected function setUp(): void
    {
        $this->dir = sys_get_temp_dir() . '/es256-' . bin2hex(random_bytes(4));
        mkdir($this->dir, 0700);
    }

    protected function tearDown(): void
    {
        foreach (glob($this->dir . '/*') ?: [] as $file) {
            unlink($file);
        }
        rmdir($this->dir);
    }

    public function testSignsAVerifiableEs256Jws(): void
    {
        [$keyFile, $public] = $this->keyPair(OPENSSL_KEYTYPE_EC);
        $signer = new Es256JwtSigner($keyFile);

        // Many signatures: r or s with a leading zero byte / high bit must still give 64 bytes.
        for ($i = 0; $i < 50; ++$i) {
            $jwt = $signer->sign(['sub' => 'u-' . $i, 'url' => 'https://x/y']);
            [$h, $p, $s] = explode('.', $jwt);
            $header = json_decode((string) base64_decode(strtr($h, '-_', '+/')), true);
            self::assertSame(['alg' => 'ES256', 'typ' => 'at+jwt', 'kid' => $signer->kid()], $header);
            self::assertSame(['sub' => 'u-' . $i, 'url' => 'https://x/y'], json_decode((string) base64_decode(strtr($p, '-_', '+/')), true));
            self::assertDoesNotMatchRegularExpression('~[+/=]~', $jwt, 'base64url without padding');
            $raw = (string) base64_decode(strtr($s, '-_', '+/'));
            self::assertSame(64, strlen($raw));
            self::assertSame(1, openssl_verify($h . '.' . $p, self::toDer($raw), $public, OPENSSL_ALGO_SHA256));
        }
    }

    public function testKidIsTheJwkThumbprint(): void
    {
        [$keyFile] = $this->keyPair(OPENSSL_KEYTYPE_EC);
        $signer = new Es256JwtSigner($keyFile);

        self::assertMatchesRegularExpression('/\A[A-Za-z0-9_-]{43}\z/', $signer->kid());
        self::assertSame($signer->kid(), (new Es256JwtSigner($keyFile))->kid());
    }

    public function testRefusesAnRsaKey(): void
    {
        [$keyFile] = $this->keyPair(OPENSSL_KEYTYPE_RSA);

        $this->expectException(\RuntimeException::class);
        $this->expectExceptionMessage('EC P-256');
        (new Es256JwtSigner($keyFile))->sign([]);
    }

    public function testMissingKeyFailsClosedWithoutThePath(): void
    {
        try {
            (new Es256JwtSigner($this->dir . '/missing.key'))->sign([]);
            self::fail('expected an exception');
        } catch (\RuntimeException $e) {
            self::assertStringNotContainsString('missing.key', $e->getMessage());
        }
    }

    /** @return array{0: string, 1: string} private key file, public key PEM */
    private function keyPair(int $type): array
    {
        $options = $type === OPENSSL_KEYTYPE_EC
            ? ['private_key_type' => OPENSSL_KEYTYPE_EC, 'curve_name' => 'prime256v1']
            : ['private_key_type' => OPENSSL_KEYTYPE_RSA, 'private_key_bits' => 2048];
        $key = openssl_pkey_new($options);
        self::assertNotFalse($key);
        openssl_pkey_export($key, $pem);
        $file = $this->dir . '/key.pem';
        file_put_contents($file, $pem);
        $details = openssl_pkey_get_details($key);
        self::assertIsArray($details);

        return [$file, (string) $details['key']];
    }

    private static function toDer(string $raw): string
    {
        $int = static function (string $bytes): string {
            $bytes = ltrim($bytes, "\0");
            if ($bytes === '' || (ord($bytes[0]) & 0x80) !== 0) {
                $bytes = "\0" . $bytes;
            }

            return "\x02" . chr(strlen($bytes)) . $bytes;
        };
        $seq = $int(substr($raw, 0, 32)) . $int(substr($raw, 32));

        return "\x30" . chr(strlen($seq)) . $seq;
    }
}
