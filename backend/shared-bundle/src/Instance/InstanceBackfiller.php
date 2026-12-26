<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Instance;

use Doctrine\DBAL\Connection;

/**
 * Fills `instance_id IS NULL` rows (contract K4, step 1 of 2; NOT NULL comes later).
 * Only rows without an instance are touched, so the operation is idempotent.
 */
final readonly class InstanceBackfiller
{
    private const COLUMN = 'instance_id';

    public function __construct(private Connection $connection)
    {
    }

    /**
     * @param array<string, string> $userInstanceMap userId => instanceId
     * @param list<BackfillTarget>  $targets         processed in order (parents first)
     * @return array<string, int> table => affected (or, in dry-run, matching) rows
     */
    public function backfill(array $userInstanceMap, array $targets, bool $dryRun = false): array
    {
        $result = [];
        foreach ($targets as $target) {
            $result[$target->table] = $this->connection->transactional(
                fn (): int => $target->isByUser()
                    ? $this->backfillByUser($target, $userInstanceMap, $dryRun)
                    : $this->backfillByParent($target, $dryRun),
            );
        }

        return $result;
    }

    /** @param array<string, string> $userInstanceMap */
    private function backfillByUser(BackfillTarget $target, array $userInstanceMap, bool $dryRun): int
    {
        $table  = $this->connection->quoteIdentifier($target->table);
        $column = $this->connection->quoteIdentifier((string) $target->userColumn);
        $total  = 0;

        foreach ($userInstanceMap as $userId => $instanceId) {
            if ($dryRun) {
                $total += (int) $this->connection->fetchOne(
                    sprintf('SELECT COUNT(*) FROM %s WHERE %s IS NULL AND %s = ?', $table, self::COLUMN, $column),
                    [(string) $userId],
                );
                continue;
            }

            $total += (int) $this->connection->executeStatement(
                sprintf('UPDATE %s SET %s = ? WHERE %s IS NULL AND %s = ?', $table, self::COLUMN, self::COLUMN, $column),
                [$instanceId, (string) $userId],
            );
        }

        return $total;
    }

    private function backfillByParent(BackfillTarget $target, bool $dryRun): int
    {
        $child  = $this->connection->quoteIdentifier($target->table);
        $parent = $this->connection->quoteIdentifier((string) $target->parentTable);
        $fk     = $this->connection->quoteIdentifier((string) $target->foreignKey);
        $from   = sprintf('%s c INNER JOIN %s p ON p.id = c.%s', $child, $parent, $fk);
        $where  = sprintf('c.%1$s IS NULL AND p.%1$s IS NOT NULL', self::COLUMN);

        if ($dryRun) {
            return (int) $this->connection->fetchOne(sprintf('SELECT COUNT(*) FROM %s WHERE %s', $from, $where));
        }

        // MySQL multi-table UPDATE syntax.
        return (int) $this->connection->executeStatement(
            sprintf('UPDATE %1$s SET c.%2$s = p.%2$s WHERE %3$s', $from, self::COLUMN, $where),
        );
    }
}
