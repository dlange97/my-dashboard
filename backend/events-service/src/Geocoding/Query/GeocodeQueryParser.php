<?php

declare(strict_types=1);

namespace App\Geocoding\Query;

use App\Geocoding\Exception\InvalidGeocodeRequestException;
use App\Geocoding\TextNormalizer;
use MyDashboard\Shared\EventListener\InstanceRequestListener;
use Symfony\Component\HttpFoundation\Request;

/**
 * Strict parsing of the geocoding query strings (GEO-13, GEO-P07): a closed list of parameters per endpoint,
 * no repeated or array parameters, numbers in plain decimal notation only, the text normalized server side.
 * Anything else is a 400 with a stable code. Error messages never echo the submitted value.
 */
final class GeocodeQueryParser
{
    public const LANGUAGES = ['pl', 'en'];
    public const DEFAULT_LANGUAGE = 'pl';
    public const QUERY_MIN = 3;
    /**
     * G1-S01: Photon's cost grows with the length and the number of terms (a 200-character query took 1.2 s), so
     * the proxy caps both: an address in Poland rarely exceeds 80 characters or 10 words. G1-R01: measured worst
     * shape (repeated rare words with diacritics, warm index) 12 words up to 1.08 s, 10 words up to 0.86 s, so 10.
     */
    public const QUERY_MAX = 100;
    public const TERMS_MAX = 10;
    public const TERM_MAX = 40;

    /** Raw limits before any processing (bytes): bigger input is not even normalized. */
    private const RAW_QUERY_STRING_MAX = 2048;
    private const RAW_TEXT_MAX = 1000;
    private const NUMBER = '/^-?\d{1,3}(?:\.\d{1,12})?$/';

    private const SEARCH_PARAMETERS = ['q', 'lang', 'lat', 'lon', InstanceRequestListener::QUERY_PARAMETER];
    private const REVERSE_PARAMETERS = ['lat', 'lon', 'lang', InstanceRequestListener::QUERY_PARAMETER];

    public function parseSearch(Request $request): GeocodeSearchQuery
    {
        $params = $this->parameters($request, self::SEARCH_PARAMETERS);

        $raw = $params['q'] ?? null;
        if ($raw === null || $raw === '') {
            throw new InvalidGeocodeRequestException('query_too_short', 'q is required.');
        }
        if (strlen($raw) > self::RAW_TEXT_MAX) {
            throw new InvalidGeocodeRequestException('query_too_long', 'q is too long.');
        }
        if (TextNormalizer::hasControlCharacters($raw)) {
            throw new InvalidGeocodeRequestException('invalid_query', 'q contains control characters.');
        }
        $text = TextNormalizer::clean($raw, self::RAW_TEXT_MAX);
        if ($text === null) {
            throw new InvalidGeocodeRequestException('invalid_query', 'q is not valid UTF-8.');
        }
        $length = mb_strlen($text, 'UTF-8');
        if ($length < self::QUERY_MIN) {
            throw new InvalidGeocodeRequestException('query_too_short', sprintf('q needs at least %d characters.', self::QUERY_MIN));
        }
        if ($length > self::QUERY_MAX) {
            throw new InvalidGeocodeRequestException('query_too_long', sprintf('q allows at most %d characters.', self::QUERY_MAX));
        }
        $terms = explode(' ', $text);
        if (count($terms) > self::TERMS_MAX) {
            throw new InvalidGeocodeRequestException('query_too_long', sprintf('q allows at most %d words.', self::TERMS_MAX));
        }
        foreach ($terms as $term) {
            if (mb_strlen($term, 'UTF-8') > self::TERM_MAX) {
                throw new InvalidGeocodeRequestException('query_too_long', sprintf('A word of q allows at most %d characters.', self::TERM_MAX));
            }
        }
        if (TextNormalizer::countLettersAndDigits($text) < 2) {
            throw new InvalidGeocodeRequestException('invalid_query', 'q needs at least 2 letters or digits.');
        }

        $biasLat = null;
        $biasLon = null;
        if (isset($params['lat']) || isset($params['lon'])) {
            [$biasLat, $biasLon] = $this->coordinates($params, 2);
        }

        return new GeocodeSearchQuery($text, $this->language($params), $biasLat, $biasLon);
    }

    public function parseReverse(Request $request): GeocodeReverseQuery
    {
        $params = $this->parameters($request, self::REVERSE_PARAMETERS);
        [$lat, $lon] = $this->coordinates($params, 5);

        return new GeocodeReverseQuery($lat, $lon, $this->language($params));
    }

    /**
     * @param list<string> $allowed
     *
     * @return array<string, string>
     */
    private function parameters(Request $request, array $allowed): array
    {
        $queryString = (string) $request->server->get('QUERY_STRING', '');
        if (strlen($queryString) > self::RAW_QUERY_STRING_MAX) {
            throw new InvalidGeocodeRequestException('query_too_long', 'The query string is too long.');
        }

        $seen = [];
        foreach (explode('&', $queryString) as $pair) {
            if ($pair === '') {
                continue;
            }
            $name = urldecode(explode('=', $pair, 2)[0]);
            if (str_contains($name, '[') || str_contains($name, ']')) {
                throw new InvalidGeocodeRequestException('invalid_query', 'Array parameters are not accepted.');
            }
            if (!in_array($name, $allowed, true)) {
                throw new InvalidGeocodeRequestException('unknown_parameter', 'Unknown query parameter.');
            }
            if (isset($seen[$name])) {
                throw new InvalidGeocodeRequestException('invalid_query', 'A query parameter is repeated.');
            }
            $seen[$name] = true;
        }

        $values = [];
        foreach ($request->query->all() as $name => $value) {
            if (!in_array($name, $allowed, true)) {
                throw new InvalidGeocodeRequestException('unknown_parameter', 'Unknown query parameter.');
            }
            if (!is_string($value)) {
                throw new InvalidGeocodeRequestException('invalid_query', 'Array parameters are not accepted.');
            }
            $values[$name] = $value;
        }

        return $values;
    }

    /**
     * @param array<string, string> $params
     *
     * @return array{float, float}
     */
    private function coordinates(array $params, int $precision): array
    {
        $lat = $this->number($params['lat'] ?? null);
        $lon = $this->number($params['lon'] ?? null);
        if ($lat === null || $lon === null || $lat < -90.0 || $lat > 90.0 || $lon < -180.0 || $lon > 180.0) {
            throw new InvalidGeocodeRequestException(
                'invalid_coordinates',
                'lat and lon must be decimal numbers in [-90, 90] and [-180, 180].',
            );
        }

        return [round($lat, $precision), round($lon, $precision)];
    }

    private function number(?string $value): ?float
    {
        if ($value === null || preg_match(self::NUMBER, $value) !== 1) {
            return null;
        }
        $number = (float) $value;

        return is_finite($number) ? $number : null;
    }

    /** @param array<string, string> $params */
    private function language(array $params): string
    {
        $lang = $params['lang'] ?? self::DEFAULT_LANGUAGE;
        if (!in_array($lang, self::LANGUAGES, true)) {
            throw new InvalidGeocodeRequestException('invalid_language', 'lang must be one of: pl, en.');
        }

        return $lang;
    }
}
