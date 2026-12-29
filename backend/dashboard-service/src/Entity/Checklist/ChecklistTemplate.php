<?php

declare(strict_types=1);

namespace App\Entity\Checklist;

use Doctrine\ORM\Mapping as ORM;
use MyDashboard\Shared\SoftDelete\SoftDeletableInterface;
use MyDashboard\Shared\SoftDelete\SoftDeletableTrait;

/**
 * Reusable checklist definition (C0 2.1). The id comes from the client (UUID v7) and is inserted only (SR-C7).
 * `version` grows with every change of the template or of its sections and items (snapshot check of run.start).
 */
#[ORM\Entity]
#[ORM\Table(name: 'checklist_template')]
#[ORM\Index(name: 'idx_cl_template_instance_owner', columns: ['instance_id', 'owner_user_id'])]
#[ORM\Index(name: 'idx_cl_template_deleted_at', columns: ['deleted_at'])]
class ChecklistTemplate implements SoftDeletableInterface
{
    use SoftDeletableTrait;

    #[ORM\Column(type: 'integer')]
    private int $version = 1;

    #[ORM\Column(type: 'string', length: 2000, nullable: true)]
    private ?string $description = null;

    #[ORM\Column(type: 'datetime_immutable')]
    private \DateTimeImmutable $createdAt;

    #[ORM\Column(type: 'datetime_immutable')]
    private \DateTimeImmutable $updatedAt;

    #[ORM\Column(type: 'string', length: 64)]
    private string $updatedByUserId;

    #[ORM\Column(type: 'string', length: 64, nullable: true)]
    private ?string $deletedByUserId = null;

    public function __construct(
        #[ORM\Id]
        #[ORM\Column(type: 'string', length: 36)]
        private string $id,
        #[ORM\Column(type: 'string', length: 36)]
        private string $instanceId,
        #[ORM\Column(type: 'string', length: 64)]
        private string $ownerUserId,
        #[ORM\Column(type: 'string', length: 200)]
        private string $title,
        \DateTimeImmutable $now,
    ) {
        $this->createdAt = $now;
        $this->updatedAt = $now;
        $this->updatedByUserId = $ownerUserId;
    }

    public function getId(): string
    {
        return $this->id;
    }

    public function getInstanceId(): string
    {
        return $this->instanceId;
    }

    public function getOwnerUserId(): string
    {
        return $this->ownerUserId;
    }

    public function getOwnerId(): string
    {
        return $this->ownerUserId;
    }

    public function getTitle(): string
    {
        return $this->title;
    }

    public function setTitle(string $title): void
    {
        $this->title = $title;
    }

    public function getDescription(): ?string
    {
        return $this->description;
    }

    public function setDescription(?string $description): void
    {
        $this->description = $description === '' ? null : $description;
    }

    public function getVersion(): int
    {
        return $this->version;
    }

    /** Any change of the template or its sections/items. */
    public function touch(string $userId, \DateTimeImmutable $now): void
    {
        ++$this->version;
        $this->updatedAt = $now;
        $this->updatedByUserId = $userId;
    }

    public function getCreatedAt(): \DateTimeImmutable
    {
        return $this->createdAt;
    }

    public function getUpdatedAt(): \DateTimeImmutable
    {
        return $this->updatedAt;
    }

    public function getUpdatedByUserId(): string
    {
        return $this->updatedByUserId;
    }

    public function trash(string $userId, \DateTimeImmutable $now): void
    {
        $this->moveToTrash($now);
        $this->deletedByUserId = $userId;
        $this->touch($userId, $now);
    }

    public function restore(string $userId, \DateTimeImmutable $now): void
    {
        $this->restoreFromTrash();
        $this->deletedByUserId = null;
        $this->touch($userId, $now);
    }

    public function getDeletedByUserId(): ?string
    {
        return $this->deletedByUserId;
    }
}
