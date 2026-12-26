<?php

declare(strict_types=1);

namespace MyDashboard\Shared\SecurityLog;

use Doctrine\DBAL\Connection;
use Doctrine\DBAL\ParameterType;

/**
 * Reads the `rate_limit_log` table written by RateLimitSubscriber (same table in every service DB).
 */
class SecurityLogRepository
{
    public function __construct(private readonly Connection $connection)
    {
    }

    public function countAll(): int
    {
        return (int) $this->connection->fetchOne('SELECT COUNT(*) FROM rate_limit_log');
    }

    /**
     * SEC-11: LIMIT/OFFSET must be bound as integers, MySQL rejects quoted strings there.
     *
     * @return list<array<string, mixed>>
     */
    public function findPaginated(int $limit, int $offset): array
    {
        /** @var list<array<string, mixed>> */
        return $this->connection->fetchAllAssociative(
            'SELECT id, ip, path, method, instance_id, is_sensitive, user_agent, created_at
             FROM rate_limit_log
             ORDER BY created_at DESC, id DESC
             LIMIT :limit OFFSET :offset',
            ['limit' => $limit, 'offset' => $offset],
            ['limit' => ParameterType::INTEGER, 'offset' => ParameterType::INTEGER],
        );
    }

    public function clearAll(): int
    {
        return (int) $this->connection->executeStatement('DELETE FROM rate_limit_log');
    }

    /** SEC-12: retention. Deletes entries older than the given moment. */
    public function purgeOlderThan(\DateTimeImmutable $before): int
    {
        return (int) $this->connection->executeStatement(
            'DELETE FROM rate_limit_log WHERE created_at < :before',
            ['before' => $before->format('Y-m-d H:i:s')],
        );
    }
}
