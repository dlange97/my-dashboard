<?php

declare(strict_types=1);

namespace MyDashboard\Shared\SoftDelete;

use Doctrine\ORM\Mapping as ORM;

/**
 * `deleted_at` column for SoftDeletableInterface entities (contract K6).
 * Declare an index on `deleted_at` on the entity (purge scans it).
 */
trait SoftDeletableTrait
{
    #[ORM\Column(type: 'datetime_immutable', nullable: true)]
    private ?\DateTimeImmutable $deletedAt = null;

    public function getDeletedAt(): ?\DateTimeImmutable
    {
        return $this->deletedAt;
    }

    public function isInTrash(): bool
    {
        return $this->deletedAt !== null;
    }

    public function moveToTrash(\DateTimeImmutable $at): void
    {
        $this->deletedAt ??= $at;
    }

    public function restoreFromTrash(): void
    {
        $this->deletedAt = null;
    }
}
