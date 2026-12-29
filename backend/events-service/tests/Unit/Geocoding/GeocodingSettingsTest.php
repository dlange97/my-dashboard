<?php

declare(strict_types=1);

namespace App\Tests\Unit\Geocoding;

use App\Geocoding\Exception\GeocodingConfigurationException;
use App\Geocoding\GeocodingSettings;
use PHPUnit\Framework\TestCase;

final class GeocodingSettingsTest extends TestCase
{
    public function testCacheKeyIsDerivedAndNeverTheSecretItself(): void
    {
        $own = $this->settings(cacheKeySecret: str_repeat('k', 32));
        $fallback = $this->settings(cacheKeySecret: '');

        self::assertSame(32, strlen($own->cacheKey()));
        self::assertNotSame(str_repeat('k', 32), $own->cacheKey());
        self::assertNotSame($own->cacheKey(), $fallback->cacheKey(), 'without an own secret APP_SECRET is the input');
        self::assertNotSame('app-secret', $fallback->cacheKey());
    }

    public function testTooShortOwnSecretIsAConfigurationError(): void
    {
        $this->expectException(GeocodingConfigurationException::class);
        $this->settings(cacheKeySecret: str_repeat('k', 31))->cacheKey();
    }

    public function testMissingSecretIsAConfigurationError(): void
    {
        $this->expectException(GeocodingConfigurationException::class);

        $this->settings(cacheKeySecret: '', appSecret: '')->cacheKey();
    }

    public function testUserAgentCarriesOnlyAPlainContact(): void
    {
        self::assertSame('MyDashboard-events/1.0', $this->settings()->userAgent());
        self::assertSame('MyDashboard-events/1.0 (+maps@example.org)', $this->settings(contact: 'maps@example.org')->userAgent());
        self::assertSame('MyDashboard-events/1.0', $this->settings(contact: "a\r\nX-Evil: 1")->userAgent());
    }

    public function testAllowedHostsAcceptCsv(): void
    {
        self::assertSame('https://nominatim.openstreetmap.org:443/search', $this->settings(hosts: ' nominatim.openstreetmap.org , other ')->endpoint()->url('/search'));
    }

    private function settings(
        string $cacheKeySecret = '',
        string $appSecret = 'app-secret',
        string $contact = '',
        string $hosts = 'nominatim.openstreetmap.org',
    ): GeocodingSettings {
        return new GeocodingSettings(true, 'https://nominatim.openstreetmap.org', $hosts, $contact, $cacheKeySecret, $appSecret);
    }
}
