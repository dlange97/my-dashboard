<?php

declare(strict_types=1);

namespace App\Service\Input;

use App\Geocoding\TextNormalizer;
use MyDashboard\Shared\Validation\Violation;

/**
 * Event `location` input (GEO-28, finding GEO-F4): finite `lat` in [-90, 90], `lon` in [-180, 180] and a
 * `display_name` of at most 255 characters after trimming, without control characters (bidi and other format
 * characters are removed, like in geocoding results). Violations are 422 on `location.<field>`.
 */
final class EventLocationInputNormalizer
{
    public const DISPLAY_NAME_MAX = 255;

    /** @return array{display_name:?string,lat:?float,lon:?float}|null */
    public function normalize(mixed $location): ?array
    {
        if ($location === null) {
            return null;
        }

        if (!is_array($location)) {
            throw Violation::exception('location', 'This value should be an object or null.');
        }

        return [
            'display_name' => $this->normalizeDisplayName($location),
            'lat' => $this->normalizeCoordinate($location, 'lat', 90.0),
            'lon' => $this->normalizeCoordinate($location, 'lon', 180.0),
        ];
    }

    /** @param array<string, mixed> $location */
    private function normalizeDisplayName(array $location): ?string
    {
        if (!array_key_exists('display_name', $location) || $location['display_name'] === null) {
            return null;
        }
        $raw = $location['display_name'];
        if (!is_string($raw) && !is_int($raw) && !is_float($raw)) {
            throw Violation::exception('location.display_name', 'This value should be a string.');
        }
        $raw = (string) $raw;
        if (TextNormalizer::hasControlCharacters($raw)) {
            throw Violation::exception('location.display_name', 'This value must not contain control characters.');
        }
        // Length is checked before cleaning too, so an overlong value is rejected instead of silently cut.
        $clean = TextNormalizer::clean($raw, PHP_INT_MAX);
        if ($clean === null) {
            throw Violation::exception('location.display_name', 'This value is not valid UTF-8.');
        }
        if (mb_strlen($clean, 'UTF-8') > self::DISPLAY_NAME_MAX) {
            throw Violation::exception(
                'location.display_name',
                sprintf('This value is too long. It should have %d characters or less.', self::DISPLAY_NAME_MAX),
            );
        }

        return $clean === '' ? null : $clean;
    }

    /** @param array<string, mixed> $location */
    private function normalizeCoordinate(array $location, string $field, float $bound): ?float
    {
        if (!array_key_exists($field, $location) || $location[$field] === null || $location[$field] === '') {
            return null;
        }

        $value = $location[$field];
        if (!is_numeric($value)) {
            throw Violation::exception('location.' . $field, 'This value should be numeric.', $value);
        }

        $number = (float) $value;
        if (!is_finite($number) || $number < -$bound || $number > $bound) {
            throw Violation::exception(
                'location.' . $field,
                sprintf('This value should be between %s and %s.', -$bound, $bound),
                $value,
            );
        }

        return $number;
    }
}
