<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Security\Revocation;

use Doctrine\DBAL\Connection;

/**
 * K33 / SR-L19: users whose access JWTs issued at or before `revoked_at` (unix seconds) are refused.
 *
 * Table `revoked_user` (created by a migration in each service, kept out of the ORM by `schema_filter`). A row only
 * matters while a JWT issued before it can still be valid; rows older than RETENTION_SECONDS are purged on write.
 * A later deactivation of the same user moves `revoked_at` forward, never back.
 */
final class RevokedUserStore
{
    public const TABLE = 'revoked_user';

    /** Far above any access JWT TTL (900 s by default, at most a few hours). */
    public const RETENTION_SECONDS = 7 * 86400;

    /** @var array<string, int|null> per-request memo (the store is reset between requests by the kernel) */
    private array $memo = [];

    public function __construct(private readonly Connection $connection)
    {
    }

    public function revoke(string $userId, int $at): void
    {
        if (!self::isValidUserId($userId) || $at <= 0) {
            throw new \InvalidArgumentException('Invalid revocation.');
        }

        $this->connection->executeStatement(
            'INSERT INTO ' . self::TABLE . ' (user_id, revoked_at) VALUES (?, ?)'
            . ' ON DUPLICATE KEY UPDATE revoked_at = GREATEST(revoked_at, VALUES(revoked_at))',
            [$userId, $at],
        );
        $this->connection->executeStatement(
            'DELETE FROM ' . self::TABLE . ' WHERE revoked_at < ?',
            [time() - self::RETENTION_SECONDS],
        );
        unset($this->memo[$userId]);
    }

    /** Unix seconds of the latest revocation of the user, or null. */
    public function revokedAt(string $userId): ?int
    {
        if (array_key_exists($userId, $this->memo)) {
            return $this->memo[$userId];
        }
        $value = $this->connection->fetchOne('SELECT revoked_at FROM ' . self::TABLE . ' WHERE user_id = ?', [$userId]);

        return $this->memo[$userId] = $value === false || $value === null ? null : (int) $value;
    }

    public function reset(): void
    {
        $this->memo = [];
    }

    public static function isValidUserId(string $userId): bool
    {
        return preg_match('~\A[A-Za-z0-9_-]{1,64}\z~', $userId) === 1;
    }
}
