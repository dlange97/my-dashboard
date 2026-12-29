<?php

declare(strict_types=1);

namespace App\Entity\Checklist;

use Doctrine\ORM\Mapping as ORM;

/**
 * Change log of an instance (C0 4.2, SR-C11/C13). References only, never content: the feed reads the current state
 * with the CURRENT access of the reader. Written and read through DBAL with an explicit instance_id (SR-C4), mapped
 * here for the schema. Retention 90 days.
 */
#[ORM\Entity]
#[ORM\Table(name: 'checklist_change')]
#[ORM\Index(name: 'idx_cl_change_created_at', columns: ['created_at'])]
#[ORM\Index(name: 'idx_cl_change_entity', columns: ['instance_id', 'entity_type', 'entity_id'])]
class ChecklistChange
{
    public function __construct(
        #[ORM\Id]
        #[ORM\Column(type: 'string', length: 36)]
        private string $instanceId,
        #[ORM\Id]
        #[ORM\Column(type: 'bigint')]
        private string $changeSeq,
        #[ORM\Column(type: 'string', length: 24)]
        private string $kind,
        #[ORM\Column(type: 'string', length: 16)]
        private string $entityType,
        #[ORM\Column(type: 'string', length: 36)]
        private string $entityId,
        #[ORM\Column(type: 'string', length: 36, nullable: true)]
        private ?string $templateId,
        #[ORM\Column(type: 'string', length: 36, nullable: true)]
        private ?string $runId,
        #[ORM\Column(type: 'string', length: 64, nullable: true)]
        private ?string $recipientUserId,
        #[ORM\Column(type: 'string', length: 64, nullable: true)]
        private ?string $actorUserId,
        #[ORM\Column(type: 'datetime_immutable')]
        private \DateTimeImmutable $createdAt,
    ) {
    }

    public function getChangeSeq(): string
    {
        return $this->changeSeq;
    }

    public function getKind(): string
    {
        return $this->kind;
    }

    public function getEntityType(): string
    {
        return $this->entityType;
    }

    public function getEntityId(): string
    {
        return $this->entityId;
    }

    public function getInstanceId(): string
    {
        return $this->instanceId;
    }

    public function getTemplateId(): ?string
    {
        return $this->templateId;
    }

    public function getRunId(): ?string
    {
        return $this->runId;
    }

    public function getRecipientUserId(): ?string
    {
        return $this->recipientUserId;
    }

    public function getActorUserId(): ?string
    {
        return $this->actorUserId;
    }

    public function getCreatedAt(): \DateTimeImmutable
    {
        return $this->createdAt;
    }
}
