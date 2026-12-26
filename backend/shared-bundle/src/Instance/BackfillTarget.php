<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Instance;

/**
 * A table whose NULL `instance_id` values can be derived either from a user column
 * (via the userId → instanceId map exported by auth-service) or from a parent table row.
 */
final readonly class BackfillTarget
{
    private function __construct(
        public string $table,
        public ?string $userColumn,
        public ?string $parentTable,
        public ?string $foreignKey,
    ) {
    }

    public static function byUser(string $table, string $userColumn): self
    {
        return new self($table, $userColumn, null, null);
    }

    /** Copies `instance_id` from $parentTable joined by $foreignKey (run after the parent target). */
    public static function byParent(string $table, string $foreignKey, string $parentTable): self
    {
        return new self($table, null, $parentTable, $foreignKey);
    }

    public function isByUser(): bool
    {
        return $this->userColumn !== null;
    }
}
