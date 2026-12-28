<?php

declare(strict_types=1);

namespace App\Entity\Tracking;

use Doctrine\ORM\Mapping as ORM;

/** Schema mapping only: every read and write goes through App\Tracking\TrackingStore (DBAL, explicit instance_id). */
#[ORM\Entity]
#[ORM\Table(name: 'tracking_run')]
#[ORM\Index(name: 'idx_tracking_run_instance', columns: ['instance_id', 'created_at'])]
#[ORM\Index(name: 'idx_tracking_run_topic', columns: ['topic_id', 'created_at'])]
#[ORM\UniqueConstraint(name: 'uniq_tracking_run_active', columns: ['active_key'])]
class TrackingRun
{
    #[ORM\Id]
    #[ORM\Column(type: 'string', length: 36)]
    public string $id;

    #[ORM\Column(type: 'string', length: 36)]
    public string $instanceId;

    #[ORM\Column(type: 'string', length: 36)]
    public string $topicId;

    #[ORM\Column(type: 'string', length: 10)]
    public string $triggerType;

    #[ORM\Column(type: 'string', length: 64, nullable: true)]
    public ?string $requestedBy = null;

    #[ORM\Column(type: 'string', length: 10)]
    public string $status;

    #[ORM\Column(type: 'string', length: 32, nullable: true)]
    public ?string $errorCode = null;

    #[ORM\Column(type: 'string', length: 16, nullable: true)]
    public ?string $provider = null;

    #[ORM\Column(type: 'string', length: 100, nullable: true)]
    public ?string $model = null;

    /** @var array<mixed>|null */
    #[ORM\Column(type: 'json', nullable: true)]
    public ?array $attempts = null;

    #[ORM\Column(type: 'bigint', options: ['default' => 0])]
    public int $reservedMicro;

    #[ORM\Column(type: 'bigint', options: ['default' => 0])]
    public int $costMicro;

    /** Month the open reservation was booked in (YYYY-MM). */
    #[ORM\Column(type: 'string', length: 7, nullable: true)]
    public ?string $budgetMonth = null;

    #[ORM\Column(type: 'integer', options: ['default' => 0])]
    public int $foundCount;

    #[ORM\Column(type: 'integer', options: ['default' => 0])]
    public int $newCount;

    #[ORM\Column(type: 'integer', options: ['default' => 0])]
    public int $rejectedCount;

    #[ORM\Column(type: 'text', nullable: true)]
    public ?string $suggestionsHtml = null;

    #[ORM\Column(type: 'string', length: 36, nullable: true)]
    public ?string $activeKey = null;

    #[ORM\Column(type: 'datetime_immutable')]
    public \DateTimeImmutable $createdAt;

    #[ORM\Column(type: 'datetime_immutable', nullable: true)]
    public ?\DateTimeImmutable $startedAt = null;

    #[ORM\Column(type: 'datetime_immutable', nullable: true)]
    public ?\DateTimeImmutable $finishedAt = null;
}
