<?php

declare(strict_types=1);

namespace App\Geocoding\Guard;

use Psr\Cache\CacheItemPoolInterface;
use Psr\Clock\ClockInterface;
use Psr\Log\LoggerInterface;

/**
 * Circuit breaker in front of Nominatim (GEO-P21). While open, requests get 503 without calling Nominatim; after
 * OPEN_SECONDS one request is let through (half-open): a success closes it, a hard failure opens it again.
 *
 * Two kinds of failure (G1-S01, G1-R01):
 *   - hard (transport, 5xx, redirect, bad body): FAILURE_THRESHOLD consecutive ones open the circuit, whoever
 *     caused them: the geocoder is down or broken;
 *   - timeouts: a caller can produce them on purpose with expensive queries, so
 *       - they open the circuit only when TIMEOUT_THRESHOLD of them within TIMEOUT_WINDOW seconds come from at
 *         least TIMEOUT_MIN_INSTANCES different instances (one tenant cannot switch geocoding off for the others);
 *       - one caller (instance + user) adds at most TIMEOUTS_PER_CALLER of them per window; on reaching that it
 *         gets a PENALTY_SECONDS penalty (429 rate_limited) and further timeouts of it are not counted;
 *       - closing the circuit clears the list, so old timeouts cannot reopen it at once.
 * Instances and callers are kept as truncated hashes only. State in the geocoding state pool, shared by every
 * PHP-FPM worker.
 */
final readonly class CircuitBreaker
{
    public const FAILURE_THRESHOLD = 5;
    public const OPEN_SECONDS = 30;
    public const TIMEOUT_THRESHOLD = 10;
    public const TIMEOUT_WINDOW = 30;
    public const TIMEOUT_MIN_INSTANCES = 2;
    public const TIMEOUTS_PER_CALLER = 3;
    public const PENALTY_SECONDS = 60;
    public const REASON_TIMEOUT = 'timeout';
    /** HTTP 403 / 429 of the geocoder: we are being throttled, stop at once. */
    public const REASON_BLOCKED = 'blocked';
    private const TIMEOUTS_KEPT = 64;
    private const KEY = 'geocoding_breaker';
    private const PENALTY_KEY = 'geocoding_penalty_';

    public function __construct(
        private CacheItemPoolInterface $pool,
        private ClockInterface $clock,
        private LoggerInterface $logger,
    ) {
    }

    /** Seconds until the circuit may close again, or null when calls are allowed. */
    public function retryAfter(): ?int
    {
        $state = $this->state();
        $now = $this->now();
        if ($state['openUntil'] > $now) {
            return max(1, (int) ceil($state['openUntil'] - $now));
        }

        return null;
    }

    /** Seconds the caller still has to wait after too many timeouts, or null. */
    public function penalty(string $instanceId, string $caller): ?int
    {
        $until = $this->pool->getItem(self::PENALTY_KEY . self::hash($instanceId . "\0" . $caller))->get();
        $now = $this->now();
        if (is_float($until) && $until > $now) {
            return max(1, (int) ceil($until - $now));
        }

        return null;
    }

    public function recordFailure(string $reason, string $instanceId, string $caller): void
    {
        $state = $this->state();
        $now = $this->now();

        if ($reason === self::REASON_TIMEOUT) {
            $instance = self::hash($instanceId);
            $who = self::hash($instanceId . "\0" . $caller);
            $timeouts = array_values(array_filter(
                $state['timeouts'],
                static fn (array $t): bool => $t[0] > $now - self::TIMEOUT_WINDOW,
            ));
            $own = count(array_filter($timeouts, static fn (array $t): bool => $t[2] === $who));
            if ($own < self::TIMEOUTS_PER_CALLER) {
                $timeouts[] = [$now, $instance, $who];
                $own++;
            }
            if ($own >= self::TIMEOUTS_PER_CALLER) {
                $this->penalize($who, $now);
            }
            $state['timeouts'] = array_slice($timeouts, -self::TIMEOUTS_KEPT);
            $instances = count(array_unique(array_column($state['timeouts'], 1)));
            if (count($state['timeouts']) >= self::TIMEOUT_THRESHOLD && $instances >= self::TIMEOUT_MIN_INSTANCES) {
                $state = $this->open($state, $now, 'timeouts', count($state['timeouts']));
            }
        } elseif ($reason === self::REASON_BLOCKED) {
            $state = $this->open($state, $now, 'blocked', 1);
        } else {
            $state['failures']++;
            if ($state['failures'] >= self::FAILURE_THRESHOLD) {
                $state = $this->open($state, $now, 'failures', $state['failures']);
            }
        }
        $this->save($state);
    }

    public function recordSuccess(): void
    {
        $state = $this->state();
        if ($state['failures'] === 0 && $state['openUntil'] === 0.0) {
            return;
        }
        if ($state['openUntil'] > 0.0) {
            $this->logger->notice('geocoding.circuit_closed');
            // G1-R01: the timeouts that opened the circuit must not reopen it on the next single timeout.
            $state['timeouts'] = [];
        }
        $this->save(['failures' => 0, 'openUntil' => 0.0, 'timeouts' => $state['timeouts']]);
    }

    private function penalize(string $who, float $now): void
    {
        $item = $this->pool->getItem(self::PENALTY_KEY . $who);
        $until = $item->get();
        if (is_float($until) && $until > $now) {
            return; // the penalty is not extended by requests that were already in flight
        }
        $item->set($now + self::PENALTY_SECONDS);
        $item->expiresAfter(self::PENALTY_SECONDS);
        $this->pool->save($item);
    }

    /**
     * @param array{failures: int, openUntil: float, timeouts: list<array{float, string, string}>} $state
     *
     * @return array{failures: int, openUntil: float, timeouts: list<array{float, string, string}>}
     */
    private function open(array $state, float $now, string $cause, int $count): array
    {
        if ($state['openUntil'] === 0.0) {
            // GEO-P33: the geocoder state is visible in the log, not in readiness.
            $this->logger->warning('geocoding.circuit_open', ['cause' => $cause, 'count' => $count, 'open_seconds' => self::OPEN_SECONDS]);
        }
        $state['openUntil'] = $now + self::OPEN_SECONDS;

        return $state;
    }

    /** @return array{failures: int, openUntil: float, timeouts: list<array{float, string, string}>} */
    private function state(): array
    {
        $value = $this->pool->getItem(self::KEY)->get();
        if (!is_array($value) || !is_int($value['failures'] ?? null) || !is_float($value['openUntil'] ?? null)) {
            return ['failures' => 0, 'openUntil' => 0.0, 'timeouts' => []];
        }
        $timeouts = [];
        foreach (is_array($value['timeouts'] ?? null) ? $value['timeouts'] : [] as $t) {
            if (is_array($t) && is_float($t[0] ?? null) && is_string($t[1] ?? null) && is_string($t[2] ?? null)) {
                $timeouts[] = [$t[0], $t[1], $t[2]];
            }
        }

        return ['failures' => $value['failures'], 'openUntil' => $value['openUntil'], 'timeouts' => $timeouts];
    }

    /** @param array{failures: int, openUntil: float, timeouts: list<array{float, string, string}>} $state */
    private function save(array $state): void
    {
        $item = $this->pool->getItem(self::KEY);
        $item->set($state);
        $item->expiresAfter(3600);
        $this->pool->save($item);
    }

    private static function hash(string $value): string
    {
        return substr(hash('sha256', $value), 0, 16);
    }

    private function now(): float
    {
        return (float) $this->clock->now()->format('U.u');
    }
}
