<?php

declare(strict_types=1);

namespace App\Tests\Support;

use Symfony\Component\HttpClient\Response\MockResponse;
use Symfony\Contracts\HttpClient\ResponseInterface;

/**
 * Test double of auth-service `GET /auth/users/exists/{id}` (SR-C21), wired as the http_client
 * mock_response_factory in when@test. Same semantics as auth-service: `exists` is true only for an
 * ACTIVE user who is a member of the instance in `X-Instance-Id`.
 *
 * State is static because the test client reboots the kernel between requests. Users not registered
 * with user() exist everywhere (keeps tests that do not care about recipients simple).
 */
final class AuthServiceFake
{
    /** @var array<string, array{instances: list<string>, active: bool, displayName: ?string}|null> null = unknown user */
    private static array $users = [];
    private static bool $down = false;

    /** @var list<array{method: string, url: string, authorization: ?string, instanceId: ?string}> */
    public static array $calls = [];

    public static function reset(): void
    {
        self::$users = [];
        self::$down  = false;
        self::$calls = [];
        ProviderFake::reset();
    }

    /** @param list<string> $instances */
    public static function user(string $userId, array $instances, bool $active = true, ?string $displayName = null): void
    {
        self::$users[$userId] = ['instances' => $instances, 'active' => $active, 'displayName' => $displayName];
    }

    public static function unknown(string $userId): void
    {
        self::$users[$userId] = null;
    }

    public static function down(): void
    {
        self::$down = true;
    }

    /** @param array<string, mixed> $options */
    public function __invoke(string $method, string $url, array $options): ResponseInterface
    {
        $instanceId = self::header($options, 'x-instance-id');
        self::$calls[] = [
            'method'        => $method,
            'url'           => $url,
            'authorization' => self::header($options, 'authorization'),
            'instanceId'    => $instanceId,
        ];

        if (self::$down) {
            return new MockResponse('', ['error' => 'Connection refused (fake)']);
        }

        if (!str_contains($url, '/auth/')) {
            return ProviderFake::respond($method, $url, $options);
        }

        $path = (string) parse_url($url, PHP_URL_PATH);
        if (preg_match('#^/auth/users/exists/([^/]+)$#', $path, $match) !== 1) {
            return new MockResponse('{"status":404}', ['http_code' => 404]);
        }

        $userId = rawurldecode($match[1]);
        $exists = true;
        $displayName = null;
        if (array_key_exists($userId, self::$users)) {
            $user   = self::$users[$userId];
            $exists = $user !== null && $user['active'] && in_array($instanceId, $user['instances'], true);
            $displayName = $exists ? $user['displayName'] : null;
        }

        return new MockResponse(
            json_encode($displayName === null ? ['exists' => $exists] : ['exists' => $exists, 'displayName' => $displayName], JSON_THROW_ON_ERROR),
            ['http_code' => 200, 'response_headers' => ['content-type: application/json']],
        );
    }

    /** @param array<string, mixed> $options */
    private static function header(array $options, string $name): ?string
    {
        $normalized = $options['normalized_headers'] ?? [];
        $line       = is_array($normalized) && isset($normalized[$name][0]) && is_string($normalized[$name][0]) ? $normalized[$name][0] : null;

        return $line === null ? null : trim(substr($line, strpos($line, ':') + 1));
    }
}
