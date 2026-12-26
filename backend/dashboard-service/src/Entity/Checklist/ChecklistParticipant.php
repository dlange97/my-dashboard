<?php

declare(strict_types=1);

namespace App\Entity\Checklist;

use Doctrine\ORM\Mapping as ORM;

/**
 * Display names of checklist participants per instance (UX A1), so that clients can show "Anna · 10:04" offline and
 * without users.* permissions. Filled from the JWT of the acting user and from auth-service when a template is shared.
 */
#[ORM\Entity]
#[ORM\Table(name: 'checklist_participant')]
class ChecklistParticipant
{
    public function __construct(
        #[ORM\Id]
        #[ORM\Column(type: 'string', length: 36)]
        private string $instanceId,
        #[ORM\Id]
        #[ORM\Column(type: 'string', length: 64)]
        private string $userId,
        #[ORM\Column(type: 'string', length: 200, nullable: true)]
        private ?string $displayName,
        #[ORM\Column(type: 'datetime_immutable')]
        private \DateTimeImmutable $updatedAt,
    ) {
    }

    public function getInstanceId(): string
    {
        return $this->instanceId;
    }

    public function getUserId(): string
    {
        return $this->userId;
    }

    public function getDisplayName(): ?string
    {
        return $this->displayName;
    }

    public function getUpdatedAt(): \DateTimeImmutable
    {
        return $this->updatedAt;
    }
}
