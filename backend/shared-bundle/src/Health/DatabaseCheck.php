<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Health;

use Doctrine\DBAL\Connection;

/**
 * The service database answers a trivial query.
 */
final readonly class DatabaseCheck implements HealthCheckInterface
{
    public function __construct(private Connection $connection)
    {
    }

    public function name(): string
    {
        return 'database';
    }

    public function check(): string
    {
        $this->connection->executeQuery('SELECT 1')->fetchOne();

        return self::OK;
    }
}
