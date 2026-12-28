<?php

declare(strict_types=1);

namespace App\Tracking\Provider;

use Symfony\Contracts\HttpClient\Exception\ExceptionInterface;
use Symfony\Contracts\HttpClient\HttpClientInterface;

/**
 * One JSON POST to a fixed host (scoped client: fixed base_uri, no redirects, no retries, SR-T16) with a deadline and
 * a response size limit. Errors become ProviderException codes; bodies and headers are never kept.
 */
final class HttpJson
{
    private const MAX_BYTES = 3_000_000;

    /**
     * @param array<string, string> $headers
     * @param array<string, mixed>  $body
     *
     * @return array<mixed>
     */
    public static function post(HttpClientInterface $client, string $path, #[\SensitiveParameter] array $headers, array $body, float $deadline): array
    {
        $left = $deadline - microtime(true);
        if ($left < 1) {
            throw new ProviderException(ProviderException::TIMEOUT);
        }
        try {
            $response = $client->request('POST', $path, [
                'headers' => $headers,
                'json' => $body,
                'timeout' => $left,
                'max_duration' => $left,
                'max_redirects' => 0,
                'on_progress' => static function (int $downloaded): void {
                    if ($downloaded > self::MAX_BYTES) {
                        throw new \LengthException('response too large');
                    }
                },
            ]);
            $status = $response->getStatusCode();
            $content = $response->getContent(false);
            $retryAfter = $response->getHeaders(false)['retry-after'][0] ?? null;
        } catch (ExceptionInterface $e) {
            // The request may have reached the vendor: assume it was billed.
            throw new ProviderException(str_contains(strtolower($e->getMessage()), 'timeout') ? ProviderException::TIMEOUT : ProviderException::UNAVAILABLE, true);
        }

        if ($status !== 200) {
            throw self::failure($status, $content, is_numeric($retryAfter) ? (int) $retryAfter : null);
        }
        $data = json_decode($content, true);
        if (!is_array($data)) {
            throw new ProviderException(ProviderException::NO_RESULT, true);
        }

        return $data;
    }

    private static function failure(int $status, string $content, ?int $retryAfter): ProviderException
    {
        // Only known marker strings are looked for; the body goes nowhere.
        $has = static fn (string $needle): bool => stripos($content, $needle) !== false;
        if ($retryAfter === null && preg_match('/"retryDelay"\s*:\s*"(\d+)/', $content, $m) === 1) {
            $retryAfter = (int) $m[1];
        }

        return match (true) {
            $status === 401, $status === 403, $status === 400 && ($has('API_KEY_INVALID') || $has('API key not valid')) => new ProviderException(ProviderException::AUTH),
            $status === 402, $status === 432, $status === 433, $has('insufficient_quota'), $has('credit balance'), $status === 429 && $has('PerDay') => new ProviderException(ProviderException::QUOTA, false, $retryAfter),
            $status === 429 => new ProviderException(ProviderException::RATE_LIMITED, false, $retryAfter),
            $status === 529 => new ProviderException(ProviderException::UNAVAILABLE),
            $status >= 500 => new ProviderException(ProviderException::UNAVAILABLE, true, $retryAfter),
            default => new ProviderException(ProviderException::REJECTED),
        };
    }
}
