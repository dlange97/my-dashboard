<?php

declare(strict_types=1);

namespace App\Entity\Checklist;

use Doctrine\ORM\Mapping as ORM;

/** Item of a run: a snapshot copy of a template item or an ad hoc item (C0 2.3). */
#[ORM\Entity]
#[ORM\Table(name: 'checklist_run_item')]
#[ORM\Index(name: 'idx_cl_run_item_instance', columns: ['instance_id'])]
class ChecklistRunItem
{
    public const STATE_UNCHECKED = 'unchecked';
    public const STATE_CHECKED = 'checked';
    public const STATE_SKIPPED = 'skipped';
    public const STATES = [self::STATE_UNCHECKED, self::STATE_CHECKED, self::STATE_SKIPPED];

    #[ORM\Column(type: 'string', length: 1000, nullable: true)]
    private ?string $note = null;

    #[ORM\Column(type: 'string', length: 16)]
    private string $state = self::STATE_UNCHECKED;

    #[ORM\Column(type: 'string', length: 64, nullable: true)]
    private ?string $stateChangedByUserId = null;

    #[ORM\Column(type: 'datetime_immutable', nullable: true)]
    private ?\DateTimeImmutable $stateChangedAt = null;

    #[ORM\Column(type: 'datetime_immutable', nullable: true)]
    private ?\DateTimeImmutable $clientStateChangedAt = null;

    #[ORM\Column(type: 'integer')]
    private int $version = 1;

    #[ORM\Column(type: 'datetime_immutable')]
    private \DateTimeImmutable $updatedAt;

    #[ORM\Column(type: 'string', length: 64)]
    private string $updatedByUserId;

    public function __construct(
        #[ORM\Id]
        #[ORM\Column(type: 'string', length: 36)]
        private string $id,
        #[ORM\Column(type: 'string', length: 36)]
        private string $instanceId,
        #[ORM\ManyToOne(targetEntity: ChecklistRun::class)]
        #[ORM\JoinColumn(name: 'run_id', referencedColumnName: 'id', nullable: false, onDelete: 'CASCADE')]
        private ChecklistRun $run,
        #[ORM\Column(type: 'string', length: 36, nullable: true)]
        private ?string $sourceItemId,
        #[ORM\Column(type: 'string', length: 36, nullable: true)]
        private ?string $sectionId,
        #[ORM\Column(type: 'string', length: 100, nullable: true)]
        private ?string $sectionTitle,
        #[ORM\Column(type: 'string', length: 500)]
        private string $text,
        #[ORM\Column(type: 'boolean')]
        private bool $required,
        #[ORM\Column(type: 'string', length: 64, options: ['collation' => 'utf8mb4_bin'])]
        private string $position,
        #[ORM\Column(type: 'boolean')]
        private bool $adHoc,
        string $userId,
        \DateTimeImmutable $now,
    ) {
        $this->updatedAt = $now;
        $this->updatedByUserId = $userId;
    }

    public function getId(): string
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

    public function getSourceItemId(): ?string
    {
        return $this->sourceItemId;
    }

    public function getSectionId(): ?string
    {
        return $this->sectionId;
    }

    public function getSectionTitle(): ?string
    {
        return $this->sectionTitle;
    }

    public function getText(): string
    {
        return $this->text;
    }

    public function setText(string $text): void
    {
        $this->text = $text;
    }

    public function getNote(): ?string
    {
        return $this->note;
    }

    public function setNote(?string $note): void
    {
        $this->note = $note === '' ? null : $note;
    }

    public function isRequired(): bool
    {
        return $this->required;
    }

    public function setRequired(bool $required): void
    {
        $this->required = $required;
    }

    public function getPosition(): string
    {
        return $this->position;
    }

    public function setPosition(string $position): void
    {
        $this->position = $position;
    }

    public function isAdHoc(): bool
    {
        return $this->adHoc;
    }

    public function getState(): string
    {
        return $this->state;
    }

    public function setState(string $state, string $userId, \DateTimeImmutable $now, ?\DateTimeImmutable $clientAt): void
    {
        $this->state = $state;
        $this->stateChangedByUserId = $userId;
        $this->stateChangedAt = $now;
        $this->clientStateChangedAt = $clientAt;
        $this->touch($userId, $now);
    }

    public function getStateChangedByUserId(): ?string
    {
        return $this->stateChangedByUserId;
    }

    public function getStateChangedAt(): ?\DateTimeImmutable
    {
        return $this->stateChangedAt;
    }

    public function getClientStateChangedAt(): ?\DateTimeImmutable
    {
        return $this->clientStateChangedAt;
    }

    public function getVersion(): int
    {
        return $this->version;
    }

    public function touch(string $userId, \DateTimeImmutable $now): void
    {
        ++$this->version;
        $this->updatedAt = $now;
        $this->updatedByUserId = $userId;
    }

    public function getUpdatedAt(): \DateTimeImmutable
    {
        return $this->updatedAt;
    }

    public function getUpdatedByUserId(): string
    {
        return $this->updatedByUserId;
    }
}
