<?php

declare(strict_types=1);

namespace App\Geocoding;

use App\Geocoding\Query\GeocodeReverseQuery;
use App\Geocoding\Query\GeocodeSearchQuery;

/**
 * Result cache key (GEO-20, GEO-P15, D-7): HMAC-SHA256 over everything that changes the result (provider, data
 * set version, endpoint, normalized query or rounded coordinates, language, bias, limit, schema version) and
 * nothing about the caller: no user, instance, IP or token. Shared by all instances on purpose (TP8 accepted).
 * The query itself is never stored; a key cannot be reversed without the secret.
 */
final readonly class GeocodeCacheKey
{
    private const SCHEMA = 1;
    private const PROVIDER = 'photon';

    public function __construct(private GeocodingSettings $settings)
    {
    }

    public function forSearch(GeocodeSearchQuery $query, int $limit): string
    {
        return $this->hash([
            'endpoint' => 'search',
            'q'        => mb_strtolower($query->text, 'UTF-8'),
            'lang'     => $query->lang,
            'biasLat'  => $query->biasLat,
            'biasLon'  => $query->biasLon,
            'limit'    => $limit,
        ]);
    }

    public function forReverse(GeocodeReverseQuery $query): string
    {
        return $this->hash([
            'endpoint' => 'reverse',
            'lat'      => $query->lat,
            'lon'      => $query->lon,
            'lang'     => $query->lang,
            'limit'    => 1,
        ]);
    }

    /** @param array<string, string|int|float|null> $parts */
    private function hash(array $parts): string
    {
        $material = ['schema' => self::SCHEMA, 'provider' => self::PROVIDER, 'dataset' => $this->settings->datasetVersion()] + $parts;

        return hash_hmac('sha256', json_encode($material, JSON_THROW_ON_ERROR | JSON_PRESERVE_ZERO_FRACTION), $this->settings->cacheKey());
    }
}
