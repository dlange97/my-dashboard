<?php

declare(strict_types=1);

namespace App\Geocoding\Nominatim;

use App\Geocoding\GeocodeResult;
use App\Geocoding\TextNormalizer;

/**
 * Nominatim `jsonv2` places (with `addressdetails`) -> GeocodeResult (GEO-P09, GEO-25). Untrusted input: every place
 * is checked and one that breaks a rule is dropped, never repaired into something else.
 *
 * - `lat` / `lon` are decimal strings, finite and inside the valid ranges;
 * - `displayName` is composed here from name, street + house number, postcode + city, state (country only when it
 *   is not Poland), parts cleaned, de-duplicated and joined with ", ", max 255 characters;
 * - `type` from `type` when it matches ^[a-z_]{1,32}$, otherwise null;
 * - `display_name`, `extratags`, `osm_id` and everything else are ignored.
 */
final class NominatimResponseMapper
{
    public const MAX_ITEMS = 5;
    public const DISPLAY_NAME_MAX = 255;
    private const PART_MAX = 120;
    private const NUMBER = '/^-?\d{1,3}(?:\.\d{1,20})?$/';

    /**
     * @param array<mixed> $places decoded response
     *
     * @return list<GeocodeResult>
     */
    public function map(array $places, int $limit = self::MAX_ITEMS): array
    {
        if (!array_is_list($places)) {
            return [];
        }

        $results = [];
        foreach ($places as $place) {
            $result = is_array($place) ? $this->mapPlace($place) : null;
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

    /** @param array<mixed> $place */
    private function mapPlace(array $place): ?GeocodeResult
    {
        $lat = $this->coordinate($place['lat'] ?? null, 90.0);
        $lon = $this->coordinate($place['lon'] ?? null, 180.0);
        if ($lat === null || $lon === null) {
            return null;
        }

        $address = is_array($place['address'] ?? null) ? $place['address'] : [];
        $displayName = $this->displayName($place, $address);
        if ($displayName === null) {
            return null;
        }

        $type = $place['type'] ?? null;
        $type = is_string($type) && preg_match('/^[a-z_]{1,32}$/', $type) === 1 ? $type : null;

        return new GeocodeResult(round($lat, 6), round($lon, 6), $displayName, $type);
    }

    private function coordinate(mixed $value, float $max): ?float
    {
        if (!is_string($value) || preg_match(self::NUMBER, $value) !== 1) {
            return null;
        }
        $number = (float) $value;

        return abs($number) <= $max ? $number : null;
    }

    /**
     * @param array<mixed> $place
     * @param array<mixed> $address
     */
    private function displayName(array $place, array $address): ?string
    {
        $name     = $this->part($place, 'name');
        $street   = $this->part($address, 'road') ?? $this->part($address, 'pedestrian') ?? $this->part($address, 'square');
        $number   = $this->part($address, 'house_number');
        $postcode = $this->part($address, 'postcode');
        $city     = $this->part($address, 'city') ?? $this->part($address, 'town') ?? $this->part($address, 'village')
            ?? $this->part($address, 'municipality');
        $state    = $this->part($address, 'state') ?? $this->part($address, 'county');
        $country  = strtoupper($this->part($address, 'country_code') ?? '') === 'PL' ? null : $this->part($address, 'country');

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

    /** @param array<mixed> $values */
    private function part(array $values, string $key): ?string
    {
        $value = $values[$key] ?? null;
        if (!is_string($value)) {
            return null;
        }
        $clean = TextNormalizer::clean($value, self::PART_MAX);

        return $clean === null || $clean === '' ? null : $clean;
    }
}
