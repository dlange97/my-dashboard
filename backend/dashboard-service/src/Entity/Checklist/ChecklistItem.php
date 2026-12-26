<?php

declare(strict_types=1);

namespace App\Entity\Checklist;

use Doctrine\ORM\Mapping as ORM;

/** Item of a template (C0 2.1). `sectionId` null = default section. Hard delete with a tombstone. */
#[ORM\Entity]
#[ORM\Table(name: 'checklist_item')]
#[ORM\Index(name: 'idx_cl_item_instance', columns: ['instance_id'])]
#[ORM\Index(name: 'idx_cl_item_section', columns: ['section_id'])]
class ChecklistItem
{
    #[ORM\Column(type: 'string', length: 1000, nullable: true)]
    private ?string $note = null;

    #[ORM\Column(type: 'boolean')]
    private bool $required = true;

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
        #[ORM\ManyToOne(targetEntity: ChecklistTemplate::class)]
        #[ORM\JoinColumn(name: 'template_id', referencedColumnName: 'id', nullable: false, onDelete: 'CASCADE')]
        private ChecklistTemplate $template,
        #[ORM\Column(type: 'string', length: 36, nullable: true)]
        private ?string $sectionId,
        #[ORM\Column(type: 'string', length: 500)]
        private string $text,
        #[ORM\Column(type: 'string', length: 64, options: ['collation' => 'utf8mb4_bin'])]
        private string $position,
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

    public function getTemplate(): ChecklistTemplate
    {
        return $this->template;
    }

    public function getSectionId(): ?string
    {
        return $this->sectionId;
    }

    public function setSectionId(?string $sectionId): void
    {
        $this->sectionId = $sectionId;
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
