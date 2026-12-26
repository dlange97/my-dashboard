<?php

declare(strict_types=1);

namespace App\Geocoding;

use App\Geocoding\Exception\GeocodingConfigurationException;
use App\Geocoding\Exception\GeocodingDisabledException;
use App\Geocoding\Exception\GeocodingRateLimitedException;
use App\Geocoding\Exception\GeocodingUnavailableException;
use App\Geocoding\Exception\UpstreamException;
use App\Geocoding\Guard\CircuitBreaker;
use App\Geocoding\Guard\ConcurrencyLimiter;
use App\Geocoding\Guard\GeocodingRateLimits;
use App\Geocoding\Guard\UpstreamTokenBucket;
use App\Geocoding\Nominatim\NominatimClient;
use App\Geocoding\Nominatim\NominatimResponseMapper;
use App\Geocoding\Query\GeocodeReverseQuery;
use App\Geocoding\Query\GeocodeSearchQuery;
use Psr\Log\LoggerInterface;
use Symfony\Component\Lock\LockInterface;

/**
 * Geocoding proxy flow (model 4.4 + addendum):
 *   enabled? -> caller limits (before the cache, hits count) -> [controller validates] -> cache
 *   -> miss: circuit closed? -> global token bucket -> concurrency slot -> Nominatim -> normalize -> cache.
 *
 * Logs (GEO-31/33): endpoint, cache hit/miss, query length, outcome and duration. Never the query, the
 * coordinates, a hash of them, the URL or anything from the upstream answer.
 */
final readonly class GeocodingService
{
    private const RETRY_AFTER_FAILURE = 5;

    public function __construct(
        private GeocodingSettings $settings,
        private GeocodingRateLimits $limits,
        private GeocodeCache $cache,
        private GeocodeCacheKey $cacheKey,
        private CircuitBreaker $breaker,
        private UpstreamTokenBucket $bucket,
        private ConcurrencyLimiter $concurrency,
        private NominatimClient $nominatim,
        private NominatimResponseMapper $mapper,
        private LoggerInterface $logger,
    ) {
    }

    /**
     * @param GeocodingRateLimits::SEARCH|GeocodingRateLimits::REVERSE $endpoint
     *
     * @throws GeocodingDisabledException|GeocodingRateLimitedException
     */
    public function admit(string $endpoint, GeocodingCaller $caller): void
    {
        if (!$this->settings->enabled) {
            // G1-S08: switched off on purpose, not an error.
            $this->logger->info('geocoding.disabled', ['endpoint' => $endpoint]);
            throw new GeocodingDisabledException();
        }
        $this->limits->consume($endpoint, $caller->instanceId, $caller->userId, $caller->ip);
    }

    /** @return list<GeocodeResult> */
    public function search(GeocodeSearchQuery $query, GeocodingCaller $caller): array
    {
        return $this->resolve(
            'search',
            $caller,
            mb_strlen($query->text, 'UTF-8'),
            fn (): string => $this->cacheKey->forSearch($query, NominatimClient::SEARCH_LIMIT),
            fn (): array => $this->mapper->map($this->nominatim->search($query), NominatimClient::SEARCH_LIMIT),
        );
    }

    public function reverse(GeocodeReverseQuery $query, GeocodingCaller $caller): ?GeocodeResult
    {
        $results = $this->resolve(
            'reverse',
            $caller,
            0,
            fn (): string => $this->cacheKey->forReverse($query),
            fn (): array => $this->mapper->map($this->nominatim->reverse($query), 1),
        );

        return $results[0] ?? null;
    }

    /**
     * @param \Closure(): string              $key
     * @param \Closure(): list<GeocodeResult> $fetch
     *
     * @return list<GeocodeResult>
     */
    private function resolve(string $endpoint, GeocodingCaller $caller, int $queryLength, \Closure $key, \Closure $fetch): array
    {
        $started = microtime(true);
        try {
            $cacheKey = $key();
        } catch (GeocodingConfigurationException $e) {
            $this->logger->critical('geocoding.misconfigured', ['reason' => $e->getMessage()]);
            throw new GeocodingUnavailableException('misconfigured', 60);
        }

        $cached = $this->cache->get($cacheKey);
        if ($cached !== null) {
            $this->log($endpoint, 'hit', $queryLength, 'ok', $started, count($cached));

            return $cached;
        }

        // G1-R01: a caller that produced too many timeouts waits, without reaching Nominatim or the breaker.
        $penalty = $this->breaker->penalty($caller->instanceId, $caller->userId);
        if ($penalty !== null) {
            $this->log($endpoint, 'miss', $queryLength, 'timeout_penalty', $started);
            throw new GeocodingRateLimitedException($penalty);
        }
        $retryAfter = $this->breaker->retryAfter();
        if ($retryAfter !== null) {
            $this->log($endpoint, 'miss', $queryLength, 'circuit_open', $started);
            throw new GeocodingUnavailableException('circuit_open', $retryAfter);
        }
        if (!$this->bucket->tryConsume()) {
            $this->log($endpoint, 'miss', $queryLength, 'upstream_rate', $started);
            throw new GeocodingUnavailableException('upstream_rate', 1);
        }
        $slot = $this->concurrency->acquire();
        if (!$slot instanceof LockInterface) {
            $this->log($endpoint, 'miss', $queryLength, 'concurrency', $started);
            throw new GeocodingUnavailableException('concurrency', 1);
        }

        try {
            $results = $fetch();
        } catch (GeocodingConfigurationException $e) {
            $this->logger->critical('geocoding.misconfigured', ['reason' => $e->getMessage()]);
            throw new GeocodingUnavailableException('misconfigured', 60);
        } catch (UpstreamException $e) {
            $this->breaker->recordFailure($e->reason, $caller->instanceId, $caller->userId);
            $this->log($endpoint, 'miss', $queryLength, $e->reason, $started);
            throw new GeocodingUnavailableException($e->reason, $this->breaker->retryAfter() ?? self::RETRY_AFTER_FAILURE);
        } finally {
            $slot->release();
        }

        $this->breaker->recordSuccess();
        $this->cache->set($cacheKey, $results);
        $this->log($endpoint, 'miss', $queryLength, 'ok', $started, count($results));

        return $results;
    }

    private function log(string $endpoint, string $cache, int $queryLength, string $outcome, float $started, ?int $items = null): void
    {
        $context = [
            'endpoint'     => $endpoint,
            'cache'        => $cache,
            'outcome'      => $outcome,
            'duration_ms'  => (int) round((microtime(true) - $started) * 1000),
        ];
        if ($endpoint === 'search') {
            $context['query_length'] = $queryLength;
        }
        if ($items !== null) {
            $context['items'] = $items;
        }
        $outcome === 'ok'
            ? $this->logger->info('geocoding.request', $context)
            : $this->logger->warning('geocoding.request', $context);
    }
}
