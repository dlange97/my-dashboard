<?php

declare(strict_types=1);

namespace App\Service;

use Doctrine\DBAL\Connection;

/**
 * Builds the userId => instanceId map used by the other services to backfill `instance_id` (contract K4).
 *
 * Rule per user: the primary `user.instance_id` when set, otherwise the only `user_instance` membership.
 * Users without any instance, or with several memberships and no primary instance, are reported as skipped.
 */
final readonly class UserInstanceMapExporter
{
    public const SKIP_NO_INSTANCE = 'no_instance';
    public const SKIP_AMBIGUOUS = 'ambiguous';

    public function __construct(private Connection $connection)
    {
    }

    /**
     * @return array{users: array<string, string>, skipped: list<array{userId: string, reason: string}>}
     */
    public function export(): array
    {
        $rows = $this->connection->fetchAllAssociative(
            'SELECT u.id AS user_id, u.instance_id AS primary_instance_id,
                    GROUP_CONCAT(ui.instance_id ORDER BY ui.instance_id) AS memberships
               FROM `user` u
          LEFT JOIN user_instance ui ON ui.user_id = u.id
           GROUP BY u.id, u.instance_id
           ORDER BY u.id',
        );

        $users   = [];
        $skipped = [];
        foreach ($rows as $row) {
            $userId  = (string) $row['user_id'];
            $primary = is_string($row['primary_instance_id']) && $row['primary_instance_id'] !== ''
                ? $row['primary_instance_id']
                : null;
            $memberships = is_string($row['memberships']) && $row['memberships'] !== ''
                ? explode(',', $row['memberships'])
                : [];

            if ($primary !== null) {
                $users[$userId] = $primary;
            } elseif (count($memberships) === 1) {
                $users[$userId] = $memberships[0];
            } else {
                $skipped[] = [
                    'userId' => $userId,
                    'reason' => $memberships === [] ? self::SKIP_NO_INSTANCE : self::SKIP_AMBIGUOUS,
                ];
            }
        }

        return ['users' => $users, 'skipped' => $skipped];
    }
}
