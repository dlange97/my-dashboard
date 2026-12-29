<?php

declare(strict_types=1);

namespace App\Entity\Checklist;

use Doctrine\ORM\Mapping as ORM;
use MyDashboard\Shared\SoftDelete\SoftDeletableInterface;
use MyDashboard\Shared\SoftDelete\SoftDeletableTrait;

/**
 * One execution of a template (C0 2.2/2.3) with its own snapshot of the items. `template` becomes NULL when the
 * template is purged from the trash; the run then keeps `templateTitle` and `frozenParticipants` (owner + recipients
 * at purge time), which decide the access from then on.
 */
#[ORM\Entity]
#[ORM\Table(name: 'checklist_run')]
#[ORM\Index(name: 'idx_cl_run_instance_template', columns: ['instance_id', 'template_id', 'status'])]
#[ORM\Index(name: 'idx_cl_run_instance_starter', columns: ['instance_id', 'started_by_user_id', 'started_at'])]
#[ORM\Index(name: 'idx_cl_run_deleted_at', columns: ['deleted_at'])]
class ChecklistRun implements SoftDeletableInterface
{
    use SoftDeletableTrait;

    public const STATUS_IN_PROGRESS = 'in_progress';
    public const STATUS_COMPLETED = 'completed';
    public const STATUS_ABANDONED = 'abandoned';
    public const STATUSES = [self::STATUS_IN_PROGRESS, self::STATUS_COMPLETED, self::STATUS_ABANDONED];

    #[ORM\Column(type: 'string', length: 16)]
    private string $status = self::STATUS_IN_PROGRESS;

    #[ORM\Column(type: 'datetime_immutable', nullable: true)]
    private ?\DateTimeImmutable $clientStartedAt = null;

    #[ORM\Column(type: 'string', length: 64, nullable: true)]
    private ?string $completedByUserId = null;

    #[ORM\Column(type: 'datetime_immutable', nullable: true)]
    private ?\DateTimeImmutable $completedAt = null;

    #[ORM\Column(type: 'integer', nullable: true)]
    private ?int $missingRequiredCount = null;

    /** @var list<string>|null */
    #[ORM\Column(type: 'json', nullable: true)]
    private ?array $frozenParticipants = null;

    #[ORM\Column(type: 'integer')]
    private int $version = 1;

    /** C-SEC-03: recorded run events (quota OpHandler::MAX_RUN_EVENTS); maintained in SQL by the sync. */
    #[ORM\Column(type: 'integer', options: ['default' => 0])]
    private int $eventCount = 0;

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
        #[ORM\ManyToOne(targetEntity: ChecklistTemplate::class)]
        #[ORM\JoinColumn(name: 'template_id', referencedColumnName: 'id', nullable: true, onDelete: 'SET NULL')]
        private ?ChecklistTemplate $template,
        #[ORM\Column(type: 'string', length: 64)]
        private string $templateOwnerUserId,
        #[ORM\Column(type: 'string', length: 200)]
        private string $templateTitle,
        #[ORM\Column(type: 'integer')]
        private int $templateVersionAtStart,
        #[ORM\Column(type: 'string', length: 200)]
        private string $title,
        #[ORM\Column(type: 'string', length: 64)]
        private string $startedByUserId,
        #[ORM\Column(type: 'datetime_immutable')]
        private \DateTimeImmutable $startedAt,
        #[ORM\Column(type: 'string', length: 8)]
        private string $snapshotSource,
    ) {
        $this->updatedAt = $startedAt;
        $this->updatedByUserId = $startedByUserId;
    }

    public function getId(): string
    {
        return $this->id;
    }

    public function getInstanceId(): string
    {
        return $this->instanceId;
    }

    public function getTemplate(): ?ChecklistTemplate
    {
        return $this->template;
    }

    public function getTemplateOwnerUserId(): string
    {
        return $this->templateOwnerUserId;
    }

    public function getTemplateTitle(): string
    {
        return $this->templateTitle;
    }

    public function getTemplateVersionAtStart(): int
    {
        return $this->templateVersionAtStart;
    }

    public function getTitle(): string
    {
        return $this->title;
    }

    public function setTitle(string $title): void
    {
        $this->title = $title;
    }

    public function getStatus(): string
    {
        return $this->status;
    }

    public function getStartedByUserId(): string
    {
        return $this->startedByUserId;
    }

    /** K6: the person who may restore the run besides the template owner. */
    public function getOwnerId(): string
    {
        return $this->startedByUserId;
    }

    public function getStartedAt(): \DateTimeImmutable
    {
        return $this->startedAt;
    }

    public function getClientStartedAt(): ?\DateTimeImmutable
    {
        return $this->clientStartedAt;
    }

    public function setClientStartedAt(?\DateTimeImmutable $at): void
    {
        $this->clientStartedAt = $at;
    }

    public function getSnapshotSource(): string
    {
        return $this->snapshotSource;
    }

    public function getCompletedByUserId(): ?string
    {
        return $this->completedByUserId;
    }

    public function getCompletedAt(): ?\DateTimeImmutable
    {
        return $this->completedAt;
    }

    public function getMissingRequiredCount(): ?int
    {
        return $this->missingRequiredCount;
    }

    public function finish(string $status, string $userId, \DateTimeImmutable $now, int $missingRequired): void
    {
        $this->status = $status;
        $this->completedByUserId = $userId;
        $this->completedAt = $now;
        $this->missingRequiredCount = $missingRequired;
        $this->touch($userId, $now);
    }

    public function reopen(string $userId, \DateTimeImmutable $now): void
    {
        $this->status = self::STATUS_IN_PROGRESS;
        $this->completedByUserId = null;
        $this->completedAt = null;
        $this->missingRequiredCount = null;
        $this->touch($userId, $now);
    }

    /** @return list<string>|null */
    public function getFrozenParticipants(): ?array
    {
        return $this->frozenParticipants;
    }

    /**
     * Template purge (C0 2.5): the run keeps its participants and loses the template.
     *
     * @param list<string> $participants
     */
    public function detachFromTemplate(array $participants): void
    {
        $this->frozenParticipants = array_values(array_unique(array_map('strval', $participants)));
        $this->template = null;
    }

    public function getVersion(): int
    {
        return $this->version;
    }

    public function getEventCount(): int
    {
        return $this->eventCount;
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
