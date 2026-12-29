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
    private const HOSTS = ['nominatim', 'geo.example.internal', 'mysql', 'auth-php'];

    /** @return iterable<string, array{string}> */
    public static function rejected(): iterable
    {
        yield 'mysql' => ['http://mysql:3306'];
        yield 'mysql on geocoder port' => ['http://mysql:8080'];
        yield 'php-fpm' => ['http://auth-php:9000'];
        yield 'php-fpm on geocoder port' => ['http://auth-php:8080'];
        yield 'ip literal' => ['http://10.0.0.5:8080'];
        yield 'ipv6 literal' => ['http://[::1]:8080'];
        yield 'user info' => ['http://user@nominatim:8080'];
        yield 'password' => ['http://user:pw@nominatim:8080'];
        yield 'http outside compose' => ['http://geo.example.internal:8080'];
        yield 'not allowlisted' => ['http://evil:8080'];
        yield 'path' => ['http://nominatim:8080/search'];
        yield 'query' => ['http://nominatim:8080?x=1'];
        yield 'fragment' => ['http://nominatim:8080#x'];
        yield 'port' => ['http://nominatim:9200'];
        yield 'default port' => ['http://nominatim'];
        yield 'scheme' => ['ftp://nominatim:8080'];
        yield 'relative' => ['nominatim:8080'];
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
        $endpoint = GeocodingEndpoint::fromUrl('http://NOMINATIM:8080/', self::HOSTS, GeocodingSettings::ALLOWED_PORTS);

        self::assertSame('http://nominatim:8080/search', $endpoint->url('/search'));
        self::assertSame('http://nominatim:8080/reverse', $endpoint->url('/reverse'));
    }

    public function testAcceptsAnotherMachineOnlyOverHttps(): void
    {
        $endpoint = GeocodingEndpoint::fromUrl('https://geo.example.internal:8080', self::HOSTS, GeocodingSettings::ALLOWED_PORTS);

        self::assertSame('https://geo.example.internal:8080/search', $endpoint->url('/search'));
    }
}
