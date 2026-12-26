<?php

declare(strict_types=1);

namespace App\Geocoding;

use App\Geocoding\Exception\GeocodingConfigurationException;

/**
 * GEOCODING_* configuration (env). The endpoint is validated on use (GEO-P04): a misconfigured geocoder makes the
 * two geocoding routes answer 503 and logs a critical line, it never takes events-service down (GEO-P33).
 */
final readonly class GeocodingSettings
{
    public const CACHE_KEY_SECRET_MIN = 32;
    public const ALLOWED_PORTS = [2322];
    public const ATTRIBUTION = 'Dane © OpenStreetMap contributors, ODbL';
    public const ATTRIBUTION_URL = 'https://www.openstreetmap.org/copyright';
    private const USER_AGENT = 'MyDashboard-events/1.0';
    private const HKDF_INFO = 'mydashboard/events-service/geocoding-cache-key/v1';

    /** @var list<string> */
    private array $allowedHosts;

    /** @param list<string>|string $allowedHosts csv env or list */
    public function __construct(
        public bool $enabled,
        private string $url,
        array|string $allowedHosts,
        private string $datasetVersion,
        private string $operatorContact,
        private string $cacheKeySecret,
        private string $appSecret,
    ) {
        $hosts = is_string($allowedHosts) ? explode(',', $allowedHosts) : $allowedHosts;
        $this->allowedHosts = array_values(array_filter(array_map('trim', $hosts), static fn (string $h): bool => $h !== ''));
    }

    public function endpoint(): GeocodingEndpoint
    {
        return GeocodingEndpoint::fromUrl($this->url, $this->allowedHosts, self::ALLOWED_PORTS);
    }

    /** Version of the served data set (dataset.lock): part of every cache key, so a data switch is a cache miss. */
    public function datasetVersion(): string
    {
        $version = trim($this->datasetVersion);
        if (preg_match('/^[A-Za-z0-9._-]{1,64}$/', $version) !== 1) {
            throw new GeocodingConfigurationException('GEOCODING_DATASET_VERSION must match [A-Za-z0-9._-]{1,64}.');
        }

        return $version;
    }

    /** Fixed product token plus the operator contact from .env (K26) when it is a plain URL or e-mail. */
    public function userAgent(): string
    {
        $contact = trim($this->operatorContact);
        if ($contact !== '' && preg_match('#^[A-Za-z0-9@._+:/-]{3,120}$#', $contact) === 1) {
            return self::USER_AGENT . ' (+' . $contact . ')';
        }

        return self::USER_AGENT;
    }

    /**
     * 32-byte HMAC key of the result cache (GEO-20), derived with HKDF so it is never APP_SECRET itself:
     * GEOCODING_CACHE_KEY_SECRET when set, otherwise APP_SECRET as input key material. A set but too short
     * secret is a configuration error (G1-S10): the operator believes in a separate key, so it is not ignored.
     */
    public function cacheKey(): string
    {
        if ($this->cacheKeySecret !== '' && strlen($this->cacheKeySecret) < self::CACHE_KEY_SECRET_MIN) {
            throw new GeocodingConfigurationException(sprintf('GEOCODING_CACHE_KEY_SECRET is shorter than %d characters.', self::CACHE_KEY_SECRET_MIN));
        }
        $secret = $this->cacheKeySecret !== '' ? $this->cacheKeySecret : $this->appSecret;
        if ($secret === '') {
            throw new GeocodingConfigurationException('No secret for the geocoding cache key.');
        }

        return hash_hkdf('sha256', $secret, 32, self::HKDF_INFO);
    }
}
