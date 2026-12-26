<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Tests\SecurityLog;

use Doctrine\DBAL\Connection;
use Doctrine\DBAL\ParameterType;
use MyDashboard\Shared\SecurityLog\SecurityLogRepository;
use PHPUnit\Framework\TestCase;

final class SecurityLogRepositoryTest extends TestCase
{
    /** SEC-11: LIMIT/OFFSET bound as strings made MySQL fail with a syntax error (HTTP 500 in 5 services). */
    public function testLimitAndOffsetAreBoundAsIntegers(): void
    {
        $connection = $this->createMock(Connection::class);
        $connection->expects(self::once())->method('fetchAllAssociative')->with(
            self::stringContains('LIMIT :limit OFFSET :offset'),
            ['limit' => 3, 'offset' => 6],
            ['limit' => ParameterType::INTEGER, 'offset' => ParameterType::INTEGER],
        )->willReturn([]);

        (new SecurityLogRepository($connection))->findPaginated(3, 6);
    }

    public function testPurgeOlderThanDeletesByDate(): void
    {
        $connection = $this->createMock(Connection::class);
        $connection->expects(self::once())->method('executeStatement')->with(
            self::stringContains('created_at < :before'),
            ['before' => '2026-11-16 12:00:00'],
        )->willReturn(7);

        self::assertSame(7, (new SecurityLogRepository($connection))->purgeOlderThan(new \DateTimeImmutable('2026-11-16 12:00:00')));
    }
}
