<?php

declare(strict_types=1);

namespace App\Tests\Support;

use Symfony\Component\HttpClient\Response\MockResponse;
use Symfony\Contracts\HttpClient\ResponseInterface;

/**
 * Test double of Nominatim behind `geocoding.http_client` (MockHttpClient, when@test). Records every request
 * (method, URL, headers) so tests can assert what would have left events-service. Static state: the test client
 * reboots the kernel between requests.
 */
final class NominatimFake
{
    /** @var list<array{method: string, url: string, headers: list<string>}> */
    public static array $calls = [];

    /** @var list<callable(string, string, array<string, mixed>): ResponseInterface> one-shot responses, FIFO */
    private static array $queue = [];

    /** @var (callable(string, string, array<string, mixed>): ResponseInterface)|null */
    private static $default = null;

    public static function reset(): void
    {
        self::$calls = [];
        self::$queue = [];
        self::$default = null;
    }

    /** @param callable(string, string, array<string, mixed>): ResponseInterface $responder */
    public static function next(callable $responder): void
    {
        self::$queue[] = $responder;
    }

    /** @param callable(string, string, array<string, mixed>): ResponseInterface $responder */
    public static function always(callable $responder): void
    {
        self::$default = $responder;
    }

    /** @param array<string, mixed> $options */
    public function __invoke(string $method, string $url, array $options): ResponseInterface
    {
        $headers = $options['headers'] ?? [];
        self::$calls[] = [
            'method'  => $method,
            'url'     => $url,
            'headers' => is_array($headers) ? array_values(array_filter($headers, 'is_string')) : [],
        ];

        $responder = array_shift(self::$queue) ?? self::$default;
        if ($responder !== null) {
            return $responder($method, $url, $options);
        }

        $place = self::place('Kraków', 50.0614, 19.9366, ['type' => 'city'], ['state' => 'województwo małopolskie']);

        return self::json(str_contains($url, '/reverse?') ? $place : [$place]);
    }

    /**
     * @param array<string, mixed> $fields
     * @param array<string, string> $address
     *
     * @return array<string, mixed>
     */
    public static function place(string $name, float $lat, float $lon, array $fields = [], array $address = []): array
    {
        return [
            'name'        => $name,
            'lat'         => (string) $lat,
            'lon'         => (string) $lon,
            'address'     => ['country_code' => 'pl'] + $address,
            'osm_id'      => 123,
            'boundingbox' => ['1', '2', '3', '4'],
            'extratags'   => ['secret' => 'x'],
        ] + $fields;
    }

    /** @param array<mixed> $body */
    public static function json(array $body, int $status = 200): MockResponse
    {
        return new MockResponse(
            json_encode($body, JSON_THROW_ON_ERROR),
            ['http_code' => $status, 'response_headers' => ['content-type: application/json;charset=utf-8']],
        );
    }
}
