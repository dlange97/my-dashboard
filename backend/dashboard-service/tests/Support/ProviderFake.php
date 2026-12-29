<?php

declare(strict_types=1);

namespace App\Tests\Support;

use Symfony\Component\HttpClient\Response\MockResponse;
use Symfony\Contracts\HttpClient\ResponseInterface;

/** Test double of the search / AI vendors: responses queued per host, every request recorded. No network. */
final class ProviderFake
{
    /** @var array<string, list<array{status: int, body: string, error: ?string}>> */
    private static array $queue = [];

    /** @var list<array{host: string, url: string, headers: string, body: array<mixed>}> */
    public static array $calls = [];

    public static function reset(): void
    {
        self::$queue = [];
        self::$calls = [];
    }

    /** @param array<mixed>|string $body */
    public static function queue(string $host, int $status, array|string $body = [], ?string $error = null): void
    {
        self::$queue[$host][] = ['status' => $status, 'body' => is_array($body) ? (string) json_encode($body) : $body, 'error' => $error];
    }

    /** @param array<string, mixed> $options */
    public static function respond(string $method, string $url, array $options): ResponseInterface
    {
        $host = (string) parse_url($url, PHP_URL_HOST);
        $sent = json_decode(is_string($options['body'] ?? null) ? $options['body'] : '', true);
        self::$calls[] = [
            'host' => $host,
            'url' => $url,
            'headers' => implode("\n", is_array($options['headers'] ?? null) ? $options['headers'] : []),
            'body' => is_array($sent) ? $sent : [],
        ];
        $next = array_shift(self::$queue[$host]) ?? ['status' => 500, 'body' => '{}', 'error' => null];
        if ($next['error'] !== null) {
            return new MockResponse('', ['error' => $next['error']]);
        }

        return new MockResponse($next['body'], ['http_code' => $next['status'], 'response_headers' => ['content-type: application/json']]);
    }
}
