<?php

declare(strict_types=1);

namespace App\Entity\Checklist;

use Doctrine\ORM\Mapping as ORM;

/** Named group of items of a template (C0 2.1). Hard delete with a tombstone in the change feed. */
#[ORM\Entity]
#[ORM\Table(name: 'checklist_section')]
#[ORM\Index(name: 'idx_cl_section_instance', columns: ['instance_id'])]
class ChecklistSection
{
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
        #[ORM\Column(type: 'string', length: 100)]
        private string $title,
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

    public function getTitle(): string
    {
        return $this->title;
    }

    public function setTitle(string $title): void
    {
        $this->title = $title;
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
