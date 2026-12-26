<?php

declare(strict_types=1);

namespace App\Geocoding;

use App\Geocoding\Exception\GeocodingConfigurationException;

/**
 * The one geocoder host events-service may talk to (GEO-P04, GEO-P05, GEO-16). Built from GEOCODING_URL and
 * checked against an explicit host and port allowlist: no user info, path, query or fragment, no IP literal, no
 * name of another compose service. Plain http only for a compose service name (no dot); a host with a dot is on
 * another machine and must use https. The proxy only ever appends `/search` or `/reverse` (GEO-P07).
 */
final readonly class GeocodingEndpoint
{
    /** Never a geocoder, even when allowlisted by mistake (SSRF pivot targets inside the compose network). */
    private const FORBIDDEN_HOSTS = [
        'localhost', 'mysql', 'rabbitmq', 'nginx', 'frontend', 'auth-php', 'dashboard-php', 'events-php',
        'notification-php', 'translation-php', 'metadata', 'metadata.google.internal',
    ];

    private function __construct(
        public string $scheme,
        public string $host,
        public int $port,
    ) {
    }

    /**
     * @param list<string> $allowedHosts
     * @param list<int>    $allowedPorts
     */
    public static function fromUrl(string $url, array $allowedHosts, array $allowedPorts): self
    {
        $parts = parse_url($url);
        if ($parts === false || !isset($parts['scheme'], $parts['host'])) {
            throw new GeocodingConfigurationException('GEOCODING_URL is not an absolute URL.');
        }
        if (isset($parts['user']) || isset($parts['pass'])) {
            throw new GeocodingConfigurationException('GEOCODING_URL must not contain user info.');
        }
        if (isset($parts['query']) || isset($parts['fragment']) || str_contains($url, '?') || str_contains($url, '#')) {
            throw new GeocodingConfigurationException('GEOCODING_URL must not contain a query or fragment.');
        }
        if (isset($parts['path']) && $parts['path'] !== '' && $parts['path'] !== '/') {
            throw new GeocodingConfigurationException('GEOCODING_URL must not contain a path.');
        }

        $scheme = strtolower($parts['scheme']);
        $host   = strtolower($parts['host']);
        if (!in_array($scheme, ['http', 'https'], true)) {
            throw new GeocodingConfigurationException('GEOCODING_URL must use http or https.');
        }
        if (filter_var(trim($host, '[]'), FILTER_VALIDATE_IP) !== false || preg_match('/^[0-9.]+$/', $host) === 1) {
            throw new GeocodingConfigurationException('GEOCODING_URL must name a host, not an IP address.');
        }
        if (preg_match('/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/', $host) !== 1) {
            throw new GeocodingConfigurationException('GEOCODING_URL has an invalid host name.');
        }
        if (str_ends_with($host, '-php')) {
            throw new GeocodingConfigurationException('GEOCODING_URL points at a host that is not a geocoder.');
        }
        foreach (self::FORBIDDEN_HOSTS as $forbidden) {
            if ($host === $forbidden || str_ends_with($host, '.' . $forbidden)) {
                throw new GeocodingConfigurationException('GEOCODING_URL points at a host that is not a geocoder.');
            }
        }
        $allowed = array_map(static fn (string $h): string => strtolower(trim($h)), $allowedHosts);
        if (!in_array($host, $allowed, true)) {
            throw new GeocodingConfigurationException('GEOCODING_URL host is not in GEOCODING_ALLOWED_HOSTS.');
        }
        if ($scheme === 'http' && str_contains($host, '.')) {
            throw new GeocodingConfigurationException('A geocoder outside the compose network requires https.');
        }

        $port = $parts['port'] ?? ($scheme === 'https' ? 443 : 80);
        if (!in_array($port, $allowedPorts, true)) {
            throw new GeocodingConfigurationException('GEOCODING_URL port is not allowed.');
        }

        return new self($scheme, $host, $port);
    }

    /** @param '/search'|'/reverse' $path */
    public function url(string $path): string
    {
        return sprintf('%s://%s:%d%s', $this->scheme, $this->host, $this->port, $path);
    }
}
