<?php

declare(strict_types=1);

namespace App\Tracking;

use MyDashboard\Shared\Validation\Violation;

/**
 * Filter schema per topic type (SR-T26): unknown fields are rejected, every text is cleaned and bounded, domains are
 * bare host names. The result is the only shape that is stored and sent to a provider (SR-T21).
 */
final class TopicFilters
{
    public const TYPES = ['real_estate', 'custom'];

    private const REAL_ESTATE = [
        'deal', 'propertyType', 'city', 'district', 'priceMin', 'priceMax', 'areaMin', 'areaMax', 'rooms', 'market',
        'seller', 'floorMin', 'floorMax', 'yearMin', 'amenities', 'excludeWords', 'domains',
    ];
    private const CUSTOM = ['query', 'mustInclude', 'excludeWords', 'maxAgeDays', 'language', 'domains'];

    /**
     * @param array<mixed> $input
     *
     * @return array<string, mixed>
     */
    public static function normalize(string $type, array $input): array
    {
        $allowed = $type === 'real_estate' ? self::REAL_ESTATE : self::CUSTOM;
        if (array_diff(array_map(strval(...), array_keys($input)), $allowed) !== []) {
            throw Violation::exception('filters', 'The filters contain unknown fields.');
        }
        $out = [
            'excludeWords' => self::words($input, 'excludeWords'),
            'domains' => self::domains($input),
        ];

        if ($type === 'custom') {
            $query = self::text($input, 'query', 500);
            if ($query === null) {
                throw Violation::exception('filters.query', 'Describe what to look for.');
            }

            return $out + [
                'query' => $query,
                'mustInclude' => self::words($input, 'mustInclude'),
                'maxAgeDays' => self::choice($input, 'maxAgeDays', [7, 30, 90], null),
                'language' => self::choice($input, 'language', ['pl', 'en'], 'pl'),
            ];
        }

        $city = self::text($input, 'city', 60);
        if ($city === null) {
            throw Violation::exception('filters.city', 'The city is required.');
        }
        $out += [
            'deal' => self::choice($input, 'deal', ['sale', 'rent'], 'sale'),
            'propertyType' => self::choice($input, 'propertyType', ['flat', 'house', 'plot'], 'flat'),
            'city' => $city,
            'district' => self::text($input, 'district', 60),
            'market' => self::choice($input, 'market', ['any', 'primary', 'secondary'], 'any'),
            'seller' => self::choice($input, 'seller', ['any', 'private', 'agency'], 'any'),
            'rooms' => self::subset($input, 'rooms', [1, 2, 3, 4]),
            'amenities' => self::subset($input, 'amenities', ['balcony', 'elevator', 'garage', 'garden']),
            'priceMin' => self::number($input, 'priceMin', 0, 1_000_000_000),
            'priceMax' => self::number($input, 'priceMax', 0, 1_000_000_000),
            'areaMin' => self::number($input, 'areaMin', 0, 1_000_000),
            'areaMax' => self::number($input, 'areaMax', 0, 1_000_000),
            'floorMin' => self::number($input, 'floorMin', 0, 100),
            'floorMax' => self::number($input, 'floorMax', 0, 100),
            'yearMin' => self::number($input, 'yearMin', 1800, 2100),
        ];
        foreach (['price', 'area', 'floor'] as $range) {
            $min = $out[$range . 'Min'];
            $max = $out[$range . 'Max'];
            if ($min !== null && $max !== null && $min > $max) {
                throw Violation::exception('filters.' . $range . 'Min', 'The minimum is greater than the maximum.');
            }
        }

        return $out;
    }

    /** @param array<mixed> $input */
    private static function text(array $input, string $key, int $max): ?string
    {
        $value = $input[$key] ?? null;
        if ($value === null || $value === '') {
            return null;
        }
        if (!is_string($value) || mb_strlen($value) > $max) {
            throw Violation::exception('filters.' . $key, sprintf('Text of at most %d characters.', $max));
        }
        $value = TextCleaner::clean($value, $max);

        return $value === '' ? null : $value;
    }

    /**
     * @param array<mixed> $input
     *
     * @return list<string>
     */
    private static function words(array $input, string $key): array
    {
        $values = self::list($input, $key);
        $out = [];
        foreach ($values as $value) {
            if (!is_string($value) || mb_strlen($value) > 40) {
                throw Violation::exception('filters.' . $key, 'At most 10 words of 40 characters.');
            }
            $word = TextCleaner::clean($value, 40);
            if ($word !== '') {
                $out[] = $word;
            }
        }

        return array_values(array_unique($out));
    }

    /**
     * @param array<mixed> $input
     *
     * @return list<string>
     */
    private static function domains(array $input): array
    {
        $out = [];
        foreach (self::list($input, 'domains') as $value) {
            $host = is_string($value) && preg_match('#[/:*@?\s]#', $value) !== 1 ? UrlValidator::host($value) : null;
            if ($host === null) {
                throw Violation::exception('filters.domains', 'Only domain names, for example otodom.pl.');
            }
            $out[] = $host;
        }

        return array_values(array_unique($out));
    }

    /**
     * @param array<mixed> $input
     *
     * @return array<mixed>
     */
    private static function list(array $input, string $key): array
    {
        $value = $input[$key] ?? [];
        if (!is_array($value) || !array_is_list($value) || count($value) > 10) {
            throw Violation::exception('filters.' . $key, 'A list of at most 10 entries.');
        }

        return $value;
    }

    /**
     * @param array<mixed>    $input
     * @param list<int|string> $allowed
     *
     * @return list<int|string>
     */
    private static function subset(array $input, string $key, array $allowed): array
    {
        $out = [];
        foreach (self::list($input, $key) as $value) {
            if (!in_array($value, $allowed, true)) {
                throw Violation::exception('filters.' . $key, 'Unknown value.');
            }
            $out[] = $value;
        }

        return array_values(array_unique($out));
    }

    /**
     * @param array<mixed>    $input
     * @param list<int|string> $allowed
     */
    private static function choice(array $input, string $key, array $allowed, int|string|null $default): int|string|null
    {
        $value = $input[$key] ?? null;
        if ($value === null) {
            return $default;
        }
        if (!in_array($value, $allowed, true)) {
            throw Violation::exception('filters.' . $key, 'Unknown value.');
        }

        /** @var int|string $value */
        return $value;
    }

    /** @param array<mixed> $input */
    private static function number(array $input, string $key, int $min, int $max): int|float|null
    {
        $value = $input[$key] ?? null;
        if ($value === null) {
            return null;
        }
        if ((!is_int($value) && !is_float($value)) || $value < $min || $value > $max) {
            throw Violation::exception('filters.' . $key, sprintf('A number between %d and %d.', $min, $max));
        }

        return $value;
    }
}
