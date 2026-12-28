<?php

declare(strict_types=1);

namespace App\Tracking;

/**
 * SR-T05: the single parser of addresses found by a search. https only, no credentials, no port, no IP literal in any
 * notation, no local names; IDN hosts become punycode. The server NEVER requests these addresses.
 */
final class UrlValidator
{
    private const TRACKING_PARAMS = '/^(utm_[a-z_]*|gclid|fbclid|msclkid|mc_cid|mc_eid)$/i';

    /** @return array{url: string, host: string}|null normalized address, or null when it must not be shown */
    public static function normalize(string $url): ?array
    {
        if ($url === '' || strlen($url) > 2048 || preg_match('/[\s\x00-\x20\x7F\\\\]/', $url) === 1 || !mb_check_encoding($url, 'UTF-8')) {
            return null;
        }
        $parts = parse_url($url);
        if ($parts === false || strtolower($parts['scheme'] ?? '') !== 'https' || isset($parts['user']) || isset($parts['pass'])) {
            return null;
        }
        if (isset($parts['port']) && $parts['port'] !== 443) {
            return null;
        }
        $host = self::host($parts['host'] ?? '');
        if ($host === null) {
            return null;
        }

        $path = rtrim(self::encode($parts['path'] ?? ''), '/');
        $query = [];
        foreach (explode('&', $parts['query'] ?? '') as $pair) {
            if ($pair !== '' && preg_match(self::TRACKING_PARAMS, explode('=', $pair, 2)[0]) !== 1) {
                $query[] = self::encode($pair);
            }
        }
        $normalized = 'https://' . $host . $path . ($query === [] ? '' : '?' . implode('&', $query));

        return strlen($normalized) > 2048 ? null : ['url' => $normalized, 'host' => $host];
    }

    /** A host name as used in "only these domains": lower case punycode, at least two labels, never an address. */
    public static function host(string $host): ?string
    {
        $host = mb_strtolower(rtrim($host, '.'));
        if ($host === '' || strlen($host) > 253) {
            return null;
        }
        if (preg_match('/[^\x21-\x7E]/', $host) === 1) {
            $ascii = idn_to_ascii($host, IDNA_NONTRANSITIONAL_TO_ASCII, INTL_IDNA_VARIANT_UTS46);
            if ($ascii === false) {
                return null;
            }
            $host = $ascii;
        }
        // The last label starts with a letter: excludes dotted, decimal, hex and octal IPv4 and single-label names.
        if (preg_match('/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z][a-z0-9-]{0,61}[a-z0-9])$/D', $host) !== 1) {
            return null;
        }

        return preg_match('/(^|\.)(localhost|local|internal|lan|home|arpa|test|invalid)$/D', $host) === 1 ? null : $host;
    }

    /** `otodom.pl` allows `www.otodom.pl`, never `evil-otodom.pl` (SR-T26). */
    /** @param list<string> $domains */
    public static function inDomains(string $host, array $domains): bool
    {
        foreach ($domains as $domain) {
            if ($host === $domain || str_ends_with($host, '.' . $domain)) {
                return true;
            }
        }

        return $domains === [];
    }

    private static function encode(string $value): string
    {
        return preg_replace_callback('/[^\x21-\x7E]|["<>`{}|^]/', static fn (array $m): string => rawurlencode($m[0]), $value) ?? '';
    }
}
