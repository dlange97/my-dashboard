<?php

declare(strict_types=1);

namespace App\Tests\Integration;

use App\Geocoding\GeocodingSettings;
use App\Geocoding\Photon\GeocodingHttpClientFactory;
use App\Geocoding\Photon\PhotonClient;
use App\Geocoding\Photon\PhotonResponseMapper;
use App\Geocoding\Query\GeocodeQueryParser;
use App\Geocoding\Query\GeocodeReverseQuery;
use App\Geocoding\Query\GeocodeSearchQuery;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

/**
 * G1: the real client against the real Photon of the dev stack (profile `geo`, imported data). Skipped unless
 * PHOTON_INTEGRATION=1:
 *   docker compose exec -T -u www-data -e PHOTON_INTEGRATION=1 events-php php bin/phpunit --group photon
 */
#[Group('photon')]
final class PhotonIntegrationTest extends TestCase
{
    private PhotonClient $client;
    private PhotonResponseMapper $mapper;

    protected function setUp(): void
    {
        if (getenv('PHOTON_INTEGRATION') !== '1') {
            self::markTestSkipped('PHOTON_INTEGRATION=1 and a running `photon` (profile geo) required.');
        }
        $url = getenv('PHOTON_INTEGRATION_URL');
        $settings = new GeocodingSettings(true, is_string($url) && $url !== '' ? $url : 'http://photon:2322', 'photon', 'integration', '', '', 'x');
        $this->client = new PhotonClient(GeocodingHttpClientFactory::create(), $settings);
        $this->mapper = new PhotonResponseMapper();
    }

    public function testSearchKrakow(): void
    {
        $results = $this->mapper->map($this->client->search(new GeocodeSearchQuery('Kraków', 'pl')));

        self::assertNotEmpty($results);
        self::assertLessThanOrEqual(5, count($results));
        self::assertStringContainsString('Kraków', $results[0]->displayName);
        self::assertEqualsWithDelta(50.06, $results[0]->lat, 0.2);
        self::assertEqualsWithDelta(19.94, $results[0]->lon, 0.2);
    }

    public function testSearchWithBiasAndEnglish(): void
    {
        $results = $this->mapper->map($this->client->search(new GeocodeSearchQuery('Rynek Główny', 'en', 50.06, 19.94)));

        self::assertNotEmpty($results);
        self::assertEqualsWithDelta(50.06, $results[0]->lat, 0.5, 'location bias prefers Kraków');
    }

    public function testReverseInWarsaw(): void
    {
        $results = $this->mapper->map($this->client->reverse(new GeocodeReverseQuery(52.2297, 21.0122, 'pl')), 1);

        self::assertCount(1, $results);
        self::assertStringContainsString('Warszawa', $results[0]->displayName);
    }

    /**
     * G1-S01: the most expensive query the parser lets through (100 characters, 10 words since G1-R01, the review's worst case
     * "Krakow" repeated) answers well within the client's 1.5 s on a warm index.
     *
     * @return iterable<string, array{string}>
     */
    public static function longestQueries(): iterable
    {
        yield 'repeated city' => [substr(str_repeat('Krakow ', 10), 0, 69)];
        yield 'polish letters' => [implode(' ', array_fill(0, 10, 'Łódźąęś'))];
        yield 'digits' => [implode(' ', array_fill(0, 10, '1234567'))];
        yield 'one long word' => [str_repeat('a', 40) . ' ' . str_repeat('b', 40) . ' Warszawa ul'];
    }

    #[\PHPUnit\Framework\Attributes\DataProvider('longestQueries')]
    public function testLongestAllowedQueryIsCheap(string $text): void
    {
        self::assertLessThanOrEqual(GeocodeQueryParser::QUERY_MAX, mb_strlen($text));
        self::assertLessThanOrEqual(GeocodeQueryParser::TERMS_MAX, count(explode(' ', $text)));
        $this->client->search(new GeocodeSearchQuery('Kraków', 'pl')); // warm-up, like the healthcheck

        $started = microtime(true);
        $this->client->search(new GeocodeSearchQuery($text, 'pl'));
        $elapsed = microtime(true) - $started;

        self::assertLessThan(1.0, $elapsed, sprintf('%.0f ms', $elapsed * 1000));
    }

    public function testServerCapsResultsAtFive(): void
    {
        $raw = $this->client->search(new GeocodeSearchQuery('war', 'pl'));

        self::assertIsArray($raw['features'] ?? null);
        self::assertLessThanOrEqual(5, count($raw['features']));
    }
}
