<?php

declare(strict_types=1);

namespace App\Geocoding\Photon;

use App\Geocoding\GeocodeResult;
use App\Geocoding\TextNormalizer;

/**
 * Photon GeoJSON -> GeocodeResult (GEO-P09, GEO-25). Untrusted input: every feature is checked and a feature
 * that breaks a rule is dropped, never repaired into something else.
 *
 * - `geometry.coordinates` is [lon, lat] (GeoJSON order); both finite and, as the index holds Poland only, inside
 *   a generous bounding box of Poland: a swapped pair (lat 14-24, lon 49-55) falls outside and is dropped;
 * - `displayName` is composed here from name, street + house number, postcode + city, state (country only when it
 *   is not Poland), parts cleaned, de-duplicated and joined with ", ", max 255 characters;
 * - `type` from `osm_value` when it matches ^[a-z_]{1,32}$, otherwise null;
 * - `extra`, `osm_id`, `extent` and everything else are ignored.
 */
final class PhotonResponseMapper
{
    public const MAX_ITEMS = 5;
    public const DISPLAY_NAME_MAX = 255;
    private const PART_MAX = 120;

    /** Poland with a margin (index built with -country-codes pl). */
    private const LAT_MIN = 48.5;
    private const LAT_MAX = 55.5;
    private const LON_MIN = 13.5;
    private const LON_MAX = 24.8;

    /**
     * @param array<mixed> $collection decoded FeatureCollection
     *
     * @return list<GeocodeResult>
     */
    public function map(array $collection, int $limit = self::MAX_ITEMS): array
    {
        $features = $collection['features'] ?? null;
        if (($collection['type'] ?? null) !== 'FeatureCollection' || !is_array($features)) {
            return [];
        }

        $results = [];
        foreach ($features as $feature) {
            $result = is_array($feature) ? $this->mapFeature($feature) : null;
            if ($result === null) {
                continue;
            }
            $results[] = $result;
            if (count($results) >= min($limit, self::MAX_ITEMS)) {
                break;
            }
        }

        return $results;
    }

    /** @param array<mixed> $feature */
    private function mapFeature(array $feature): ?GeocodeResult
    {
        $geometry = $feature['geometry'] ?? null;
        $properties = $feature['properties'] ?? null;
        if (!is_array($geometry) || !is_array($properties) || ($geometry['type'] ?? null) !== 'Point') {
            return null;
        }
        $coordinates = $geometry['coordinates'] ?? null;
        if (!is_array($coordinates) || count($coordinates) !== 2 || !array_is_list($coordinates)) {
            return null;
        }
        [$lon, $lat] = $coordinates;
        if (!is_int($lat) && !is_float($lat) || !is_int($lon) && !is_float($lon)) {
            return null;
        }
        $lat = (float) $lat;
        $lon = (float) $lon;
        if (!is_finite($lat) || !is_finite($lon)) {
            return null;
        }
        if ($lat < self::LAT_MIN || $lat > self::LAT_MAX || $lon < self::LON_MIN || $lon > self::LON_MAX) {
            return null;
        }

        $displayName = $this->displayName($properties);
        if ($displayName === null) {
            return null;
        }

        $type = $properties['osm_value'] ?? null;
        $type = is_string($type) && preg_match('/^[a-z_]{1,32}$/', $type) === 1 ? $type : null;

        return new GeocodeResult(round($lat, 6), round($lon, 6), $displayName, $type);
    }

    /** @param array<mixed> $properties */
    private function displayName(array $properties): ?string
    {
        $name     = $this->part($properties, 'name');
        $street   = $this->part($properties, 'street');
        $number   = $this->part($properties, 'housenumber');
        $postcode = $this->part($properties, 'postcode');
        $city     = $this->part($properties, 'city') ?? $this->part($properties, 'town') ?? $this->part($properties, 'village');
        $state    = $this->part($properties, 'state') ?? $this->part($properties, 'county');
        $country  = strtoupper((string) ($properties['countrycode'] ?? '')) === 'PL' ? null : $this->part($properties, 'country');

        $streetLine = $street !== null ? trim($street . ' ' . ($number ?? '')) : null;
        $cityLine = $city !== null && $name !== null && mb_strtolower($city) === mb_strtolower($name)
            ? $postcode
            : trim(($postcode ?? '') . ' ' . ($city ?? ''));

        $parts = [];
        $seen = [];
        foreach ([$name, $streetLine, $cityLine, $state, $country] as $part) {
            if ($part === null || $part === '') {
                continue;
            }
            $key = mb_strtolower($part);
            if (isset($seen[$key])) {
                continue;
            }
            $seen[$key] = true;
            $parts[] = $part;
        }
        if ($parts === []) {
            return null;
        }

        $joined = TextNormalizer::clean(implode(', ', $parts), self::DISPLAY_NAME_MAX);

        return $joined === null || $joined === '' ? null : rtrim($joined, ', ');
    }

    /** @param array<mixed> $properties */
    private function part(array $properties, string $key): ?string
    {
        $value = $properties[$key] ?? null;
        if (is_int($value)) {
            $value = (string) $value;
        }
        if (!is_string($value)) {
            return null;
        }
        $clean = TextNormalizer::clean($value, self::PART_MAX);

        return $clean === null || $clean === '' ? null : $clean;
    }
}
