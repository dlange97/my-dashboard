<?php

declare(strict_types=1);

namespace App\Tests\Unit\Geocoding;

use App\Geocoding\GeocodeCacheKey;
use App\Geocoding\GeocodingSettings;
use App\Geocoding\Query\GeocodeReverseQuery;
use App\Geocoding\Query\GeocodeSearchQuery;
use PHPUnit\Framework\TestCase;

/** GEO-20 / GEO-P15: key = HMAC over result-relevant inputs, data set version included. */
final class GeocodeCacheKeyTest extends TestCase
{
    public function testDatasetVersionChangesEveryKey(): void
    {
        $search = new GeocodeSearchQuery('Kraków', 'pl');
        $reverse = new GeocodeReverseQuery(50.06, 19.94, 'pl');

        self::assertNotSame($this->key('release-261220')->forSearch($search, 5), $this->key('release-261227')->forSearch($search, 5));
        self::assertNotSame($this->key('release-261220')->forReverse($reverse), $this->key('release-261227')->forReverse($reverse));
    }

    public function testResultRelevantInputsChangeTheKeyAndCaseDoesNot(): void
    {
        $key = $this->key('release-261220');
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
        $other = new GeocodeCacheKey(new GeocodingSettings(true, 'http://photon:2322', 'photon', 'release-261220', '', str_repeat('z', 40), 'x'));

        self::assertNotSame($this->key('release-261220')->forSearch($query, 5), $other->forSearch($query, 5));
    }

    private function key(string $dataset): GeocodeCacheKey
    {
        return new GeocodeCacheKey(new GeocodingSettings(true, 'http://photon:2322', 'photon', $dataset, '', str_repeat('s', 40), 'x'));
    }
}
