<?php

declare(strict_types=1);

namespace MyDashboard\Shared\SoftDelete;

/**
 * Entity that is moved to the trash instead of being deleted (contract K6).
 */
interface SoftDeletableInterface
{
    public function getDeletedAt(): ?\DateTimeImmutable;

    public function isInTrash(): bool;

    public function moveToTrash(\DateTimeImmutable $at): void;

    public function restoreFromTrash(): void;

    public function getOwnerId(): ?string;
}
