<?php

declare(strict_types=1);

namespace App\Entity\Checklist;

use Doctrine\ORM\Mapping as ORM;

/**
 * Idempotency of sync operations (SR-C6): per (user, instance, opId) the SHA-256 of the canonical operation and the
 * status/code of its result, never the state of a record. Retention 90 days.
 */
#[ORM\Entity]
#[ORM\Table(name: 'checklist_sync_op')]
#[ORM\Index(name: 'idx_cl_sync_op_created_at', columns: ['created_at'])]
class ChecklistSyncOp
{
    public function __construct(
        #[ORM\Id]
        #[ORM\Column(type: 'string', length: 64)]
        private string $userId,
        #[ORM\Id]
        #[ORM\Column(type: 'string', length: 36)]
        private string $instanceId,
        #[ORM\Id]
        #[ORM\Column(type: 'string', length: 36)]
        private string $opId,
        #[ORM\Column(type: 'string', length: 64)]
        private string $opHash,
        #[ORM\Column(type: 'string', length: 16)]
        private string $status,
        #[ORM\Column(type: 'string', length: 32, nullable: true)]
        private ?string $code,
        #[ORM\Column(type: 'datetime_immutable')]
        private \DateTimeImmutable $createdAt,
    ) {
    }

    public function getUserId(): string
    {
        return $this->userId;
    }

    public function getInstanceId(): string
    {
        return $this->instanceId;
    }

    public function getOpId(): string
    {
        return $this->opId;
    }

    public function getOpHash(): string
    {
        return $this->opHash;
    }

    public function getStatus(): string
    {
        return $this->status;
    }

    public function getCode(): ?string
    {
        return $this->code;
    }

    public function getCreatedAt(): \DateTimeImmutable
    {
        return $this->createdAt;
    }
}
