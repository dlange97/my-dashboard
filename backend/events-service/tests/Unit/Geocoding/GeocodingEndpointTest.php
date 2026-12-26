<?php

declare(strict_types=1);

namespace App\Tests\Unit\Geocoding;

use App\Geocoding\Exception\GeocodingConfigurationException;
use App\Geocoding\GeocodingEndpoint;
use App\Geocoding\GeocodingSettings;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

/** GEO-P04 / GEO-P05: the geocoder URL allowlist ("boot test" of the configuration). */
final class GeocodingEndpointTest extends TestCase
{
    private const HOSTS = ['photon', 'geo.example.internal', 'mysql', 'auth-php'];

    /** @return iterable<string, array{string}> */
    public static function rejected(): iterable
    {
        yield 'mysql' => ['http://mysql:3306'];
        yield 'mysql on geocoder port' => ['http://mysql:2322'];
        yield 'php-fpm' => ['http://auth-php:9000'];
        yield 'php-fpm on geocoder port' => ['http://auth-php:2322'];
        yield 'ip literal' => ['http://10.0.0.5:2322'];
        yield 'ipv6 literal' => ['http://[::1]:2322'];
        yield 'user info' => ['http://user@photon:2322'];
        yield 'password' => ['http://user:pw@photon:2322'];
        yield 'http outside compose' => ['http://geo.example.internal:2322'];
        yield 'not allowlisted' => ['http://evil:2322'];
        yield 'path' => ['http://photon:2322/api'];
        yield 'query' => ['http://photon:2322?x=1'];
        yield 'fragment' => ['http://photon:2322#x'];
        yield 'port' => ['http://photon:9200'];
        yield 'default port' => ['http://photon'];
        yield 'scheme' => ['ftp://photon:2322'];
        yield 'relative' => ['photon:2322'];
        yield 'empty' => [''];
    }

    #[DataProvider('rejected')]
    public function testRejectsUnsafeUrls(string $url): void
    {
        $this->expectException(GeocodingConfigurationException::class);

        GeocodingEndpoint::fromUrl($url, self::HOSTS, GeocodingSettings::ALLOWED_PORTS);
    }

    public function testAcceptsTheComposeServiceOverHttp(): void
    {
        $endpoint = GeocodingEndpoint::fromUrl('http://PHOTON:2322/', self::HOSTS, GeocodingSettings::ALLOWED_PORTS);

        self::assertSame('http://photon:2322/api', $endpoint->url('/api'));
        self::assertSame('http://photon:2322/reverse', $endpoint->url('/reverse'));
    }

    public function testAcceptsAnotherMachineOnlyOverHttps(): void
    {
        $endpoint = GeocodingEndpoint::fromUrl('https://geo.example.internal:2322', self::HOSTS, GeocodingSettings::ALLOWED_PORTS);

        self::assertSame('https://geo.example.internal:2322/api', $endpoint->url('/api'));
    }
}
