<?php

declare(strict_types=1);

namespace App\Geocoding;

use Doctrine\DBAL\Connection;
use Psr\Clock\ClockInterface;
use Psr\Log\LoggerInterface;

/**
 * Result cache in the events database (`geocode_cache`, GEO-P15/P17): only the normalized result list as JSON
 * (never a raw upstream answer, never the query), at most ENTRY_MAX_BYTES per entry, TTL 7 days for results and
 * 1 hour for empty answers; errors are never cached. Bounded by `app:geocoding:prune-cache` (scheduler). JSON is
 * decoded into plain arrays: no PHP unserialize on data read back from the database. A database error is a miss.
 */
final readonly class GeocodeCache
{
    public const TTL_RESULTS = 7 * 86400;
    public const TTL_EMPTY = 3600;
    public const ENTRY_MAX_BYTES = 4096;
    public const TABLE = 'geocode_cache';

    public function __construct(
        private Connection $connection,
        private ClockInterface $clock,
        private LoggerInterface $logger,
    ) {
    }

    /** @return list<GeocodeResult>|null null = miss */
    public function get(string $key): ?array
    {
        try {
            $payload = $this->connection->fetchOne(
                'SELECT payload FROM ' . self::TABLE . ' WHERE cache_key = ? AND expires_at > ?',
                [$key, $this->now()],
            );
        } catch (\Throwable) {
            $this->logger->warning('geocoding.cache_read_failed');

            return null;
        }
        if (!is_string($payload)) {
            return null;
        }

        try {
            $data = json_decode($payload, true, 4, JSON_THROW_ON_ERROR);
        } catch (\JsonException) {
            return null;
        }
        if (!is_array($data) || !array_is_list($data)) {
            return null;
        }
        $results = [];
        foreach ($data as $entry) {
            $result = GeocodeResult::fromArray($entry);
            if ($result === null) {
                return null;
            }
            $results[] = $result;
        }

        return $results;
    }

    /** @param list<GeocodeResult> $results */
    public function set(string $key, array $results): void
    {
        $payload = json_encode(array_map(static fn (GeocodeResult $r): array => $r->toArray(), $results), JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE | JSON_PRESERVE_ZERO_FRACTION);
        if (strlen($payload) > self::ENTRY_MAX_BYTES) {
            return;
        }
        $now = $this->clock->now();
        $ttl = $results === [] ? self::TTL_EMPTY : self::TTL_RESULTS;

        try {
            $this->connection->executeStatement(
                'INSERT INTO ' . self::TABLE . ' (cache_key, payload, expires_at, created_at) VALUES (?, ?, ?, ?)'
                . ' ON DUPLICATE KEY UPDATE payload = VALUES(payload), expires_at = VALUES(expires_at), created_at = VALUES(created_at)',
                [$key, $payload, $now->modify('+' . $ttl . ' seconds')->format('Y-m-d H:i:s'), $now->format('Y-m-d H:i:s')],
            );
        } catch (\Throwable) {
            $this->logger->warning('geocoding.cache_write_failed');
        }
    }

    /**
     * Deletes expired entries, then the oldest ones above `maxEntries`.
     *
     * @return array{expired: int, overflow: int, remaining: int}
     */
    public function prune(int $maxEntries): array
    {
        $expired = (int) $this->connection->executeStatement('DELETE FROM ' . self::TABLE . ' WHERE expires_at <= ?', [$this->now()]);
        $count = (int) $this->connection->fetchOne('SELECT COUNT(*) FROM ' . self::TABLE);
        $overflow = 0;
        if ($count > $maxEntries) {
            $excess = $count - $maxEntries;
            $overflow = (int) $this->connection->executeStatement(
                'DELETE FROM ' . self::TABLE . ' ORDER BY created_at ASC LIMIT ' . $excess,
            );
            $count -= $overflow;
        }

        return ['expired' => $expired, 'overflow' => $overflow, 'remaining' => $count];
    }

    private function now(): string
    {
        return $this->clock->now()->format('Y-m-d H:i:s');
    }
}
