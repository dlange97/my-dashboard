<?php

declare(strict_types=1);

namespace App\Tests\Support;

use Symfony\Component\HttpClient\Response\MockResponse;
use Symfony\Contracts\HttpClient\ResponseInterface;

/**
 * Test double of Photon behind `geocoding.http_client` (MockHttpClient, when@test). Records every request
 * (method, URL, headers) so tests can assert what would have left events-service. Static state: the test client
 * reboots the kernel between requests.
 */
final class PhotonFake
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

        return self::json(self::collection([self::feature('Kraków', 50.0614, 19.9366, ['osm_value' => 'city', 'state' => 'województwo małopolskie'])]));
    }

    /**
     * @param list<array<string, mixed>> $features
     *
     * @return array<string, mixed>
     */
    public static function collection(array $features): array
    {
        return ['type' => 'FeatureCollection', 'features' => $features];
    }

    /**
     * @param array<string, mixed> $properties
     *
     * @return array<string, mixed>
     */
    public static function feature(string $name, float $lat, float $lon, array $properties = []): array
    {
        return [
            'type'       => 'Feature',
            'geometry'   => ['type' => 'Point', 'coordinates' => [$lon, $lat]],
            'properties' => ['name' => $name, 'countrycode' => 'PL', 'osm_id' => 123, 'extent' => [1, 2, 3, 4], 'extra' => ['secret' => 'x']] + $properties,
        ];
    }

    /** @param array<string, mixed> $body */
    public static function json(array $body, int $status = 200): MockResponse
    {
        return new MockResponse(
            json_encode($body, JSON_THROW_ON_ERROR),
            ['http_code' => $status, 'response_headers' => ['content-type: application/json;charset=utf-8']],
        );
    }
}
