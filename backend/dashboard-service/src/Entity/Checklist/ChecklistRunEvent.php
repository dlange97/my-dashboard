<?php

declare(strict_types=1);

namespace App\Entity\Checklist;

use Doctrine\ORM\Mapping as ORM;

/**
 * Append-only log of a run (C0 2.4): who changed what and when. Values are states and statuses only, never
 * user text (SR-C25). Deleted with the run (purge). Types: App\Checklist\ChecklistRunEventType.
 */
#[ORM\Entity]
#[ORM\Table(name: 'checklist_run_event')]
#[ORM\Index(name: 'idx_cl_run_event_instance', columns: ['instance_id'])]
class ChecklistRunEvent
{
    #[ORM\Id]
    #[ORM\GeneratedValue]
    #[ORM\Column(type: 'bigint')]
    private ?string $id = null;

    public function __construct(
        #[ORM\Column(type: 'string', length: 36)]
        private string $instanceId,
        #[ORM\ManyToOne(targetEntity: ChecklistRun::class)]
        #[ORM\JoinColumn(name: 'run_id', referencedColumnName: 'id', nullable: false, onDelete: 'CASCADE')]
        private ChecklistRun $run,
        #[ORM\Column(type: 'string', length: 32)]
        private string $type,
        #[ORM\Column(type: 'string', length: 64)]
        private string $userId,
        #[ORM\Column(type: 'datetime_immutable')]
        private \DateTimeImmutable $serverAt,
        #[ORM\Column(type: 'string', length: 36, nullable: true)]
        private ?string $runItemId = null,
        #[ORM\Column(type: 'string', length: 16, nullable: true)]
        private ?string $fromValue = null,
        #[ORM\Column(type: 'string', length: 16, nullable: true)]
        private ?string $toValue = null,
        #[ORM\Column(type: 'string', length: 36, nullable: true)]
        private ?string $deviceId = null,
        #[ORM\Column(type: 'string', length: 36, nullable: true)]
        private ?string $opId = null,
        #[ORM\Column(type: 'datetime_immutable', nullable: true)]
        private ?\DateTimeImmutable $clientAt = null,
    ) {
    }

    public function getId(): ?string
    {
        return $this->id;
    }

    public function getInstanceId(): string
    {
        return $this->instanceId;
    }

    public function getRun(): ChecklistRun
    {
        return $this->run;
    }

    public function getType(): string
    {
        return $this->type;
    }

    public function getUserId(): string
    {
        return $this->userId;
    }

    public function getServerAt(): \DateTimeImmutable
    {
        return $this->serverAt;
    }

    public function getRunItemId(): ?string
    {
        return $this->runItemId;
    }

    public function getFromValue(): ?string
    {
        return $this->fromValue;
    }

    public function getToValue(): ?string
    {
        return $this->toValue;
    }

    public function getDeviceId(): ?string
    {
        return $this->deviceId;
    }

    public function getOpId(): ?string
    {
        return $this->opId;
    }

    public function getClientAt(): ?\DateTimeImmutable
    {
        return $this->clientAt;
    }
}
