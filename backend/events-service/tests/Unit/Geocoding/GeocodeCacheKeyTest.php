<?php

declare(strict_types=1);

namespace App\Tests\Unit\Geocoding;

use App\Geocoding\GeocodeCacheKey;
use App\Geocoding\GeocodingSettings;
use App\Geocoding\Query\GeocodeReverseQuery;
use App\Geocoding\Query\GeocodeSearchQuery;
use PHPUnit\Framework\TestCase;

/** GEO-20 / GEO-P15: key = HMAC over result-relevant inputs. */
final class GeocodeCacheKeyTest extends TestCase
{
    public function testResultRelevantInputsChangeTheKeyAndCaseDoesNot(): void
    {
        $key = $this->key();
        $base = $key->forSearch(new GeocodeSearchQuery('Kraków', 'pl'), 5);

        self::assertSame($base, $key->forSearch(new GeocodeSearchQuery('KRAKÓW', 'pl'), 5));
        self::assertNotSame($base, $key->forSearch(new GeocodeSearchQuery('Kraków', 'en'), 5));
        self::assertNotSame($base, $key->forSearch(new GeocodeSearchQuery('Kraków', 'pl', 50.06, 19.94), 5));
        self::assertNotSame($base, $key->forSearch(new GeocodeSearchQuery('Kraków', 'pl'), 1));
        self::assertMatchesRegularExpression('/^[0-9a-f]{64}$/', $base);
    }

    public function testSecretChangesTheKey(): void
    {
        $query = new GeocodeSearchQuery('Kraków', 'pl');
        $other = new GeocodeCacheKey(new GeocodingSettings(true, 'https://nominatim.openstreetmap.org', 'nominatim.openstreetmap.org', '', str_repeat('z', 40), 'x'));

        self::assertNotSame($this->key()->forSearch($query, 5), $other->forSearch($query, 5));
    }

    private function key(): GeocodeCacheKey
    {
        return new GeocodeCacheKey(new GeocodingSettings(true, 'https://nominatim.openstreetmap.org', 'nominatim.openstreetmap.org', '', str_repeat('s', 40), 'x'));
    }
}
