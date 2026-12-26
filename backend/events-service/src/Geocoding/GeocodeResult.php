<?php

declare(strict_types=1);

namespace App\Geocoding;

/** One normalized geocoding hit: the only data that leaves the proxy and the only data cached (GEO-22). */
final readonly class GeocodeResult
{
    public function __construct(
        public float $lat,
        public float $lon,
        public string $displayName,
        public ?string $type,
    ) {
    }

    /** @return array{lat: float, lon: float, displayName: string, type: ?string} */
    public function toArray(): array
    {
        return ['lat' => $this->lat, 'lon' => $this->lon, 'displayName' => $this->displayName, 'type' => $this->type];
    }

    /** Rebuilds a cached entry; anything that does not match the shape exactly is rejected (null). */
    public static function fromArray(mixed $data): ?self
    {
        if (
            !is_array($data)
            || !isset($data['lat'], $data['lon'], $data['displayName'])
            || !is_float($data['lat']) && !is_int($data['lat'])
            || !is_float($data['lon']) && !is_int($data['lon'])
            || !is_string($data['displayName'])
            || !array_key_exists('type', $data)
            || $data['type'] !== null && !is_string($data['type'])
        ) {
            return null;
        }

        return new self((float) $data['lat'], (float) $data['lon'], $data['displayName'], $data['type']);
    }
}
