<?php

declare(strict_types=1);

namespace App\Entity\Checklist;

use Doctrine\ORM\Mapping as ORM;

/**
 * Share of a template with one user (C0 2.6): access to the template and all of its runs. A revoked share keeps its
 * row (`revokedAt`): it is the audit trail and tells `access_revoked` (had access) from `not_found` (never had).
 */
#[ORM\Entity]
#[ORM\Table(name: 'checklist_template_share')]
#[ORM\Index(name: 'idx_cl_share_instance_user', columns: ['instance_id', 'user_id'])]
class ChecklistTemplateShare
{
    #[ORM\Column(type: 'datetime_immutable', nullable: true)]
    private ?\DateTimeImmutable $revokedAt = null;

    #[ORM\Column(type: 'string', length: 64, nullable: true)]
    private ?string $revokedByUserId = null;

    public function __construct(
        #[ORM\Id]
        #[ORM\ManyToOne(targetEntity: ChecklistTemplate::class)]
        #[ORM\JoinColumn(name: 'template_id', referencedColumnName: 'id', nullable: false, onDelete: 'CASCADE')]
        private ChecklistTemplate $template,
        #[ORM\Id]
        #[ORM\Column(type: 'string', length: 64)]
        private string $userId,
        #[ORM\Column(type: 'string', length: 36)]
        private string $instanceId,
        #[ORM\Column(type: 'datetime_immutable')]
        private \DateTimeImmutable $grantedAt,
        #[ORM\Column(type: 'string', length: 64)]
        private string $grantedByUserId,
    ) {
    }

    public function getTemplate(): ChecklistTemplate
    {
        return $this->template;
    }

    public function getUserId(): string
    {
        return $this->userId;
    }

    public function getInstanceId(): string
    {
        return $this->instanceId;
    }

    public function isActive(): bool
    {
        return $this->revokedAt === null;
    }

    public function getGrantedAt(): \DateTimeImmutable
    {
        return $this->grantedAt;
    }

    public function grant(string $byUserId, \DateTimeImmutable $now): void
    {
        $this->revokedAt = null;
        $this->revokedByUserId = null;
        $this->grantedAt = $now;
        $this->grantedByUserId = $byUserId;
    }

    public function revoke(string $byUserId, \DateTimeImmutable $now): void
    {
        $this->revokedAt = $now;
        $this->revokedByUserId = $byUserId;
    }

    public function getRevokedAt(): ?\DateTimeImmutable
    {
        return $this->revokedAt;
    }

    public function getRevokedByUserId(): ?string
    {
        return $this->revokedByUserId;
    }

    public function getGrantedByUserId(): string
    {
        return $this->grantedByUserId;
    }
}
