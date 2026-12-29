<?php

declare(strict_types=1);

namespace App\Entity\Tracking;

use Doctrine\ORM\Mapping as ORM;

/** Schema mapping only: every read and write goes through App\Tracking\TrackingStore (DBAL, explicit instance_id). */
#[ORM\Entity]
#[ORM\Table(name: 'tracking_topic')]
#[ORM\Index(name: 'idx_tracking_topic_instance', columns: ['instance_id', 'deleted_at'])]
#[ORM\Index(name: 'idx_tracking_topic_due', columns: ['next_run_at'])]
class TrackingTopic
{
    #[ORM\Id]
    #[ORM\Column(type: 'string', length: 36)]
    public string $id;

    #[ORM\Column(type: 'string', length: 36)]
    public string $instanceId;

    #[ORM\Column(type: 'string', length: 16)]
    public string $type;

    #[ORM\Column(type: 'string', length: 100)]
    public string $name;

    /** @var array<mixed> */
    #[ORM\Column(type: 'json')]
    public array $filters;

    #[ORM\Column(type: 'string', length: 8)]
    public string $schedule;

    #[ORM\Column(type: 'datetime_immutable', nullable: true)]
    public ?\DateTimeImmutable $nextRunAt = null;

    #[ORM\Column(type: 'datetime_immutable', nullable: true)]
    public ?\DateTimeImmutable $lastRunAt = null;

    #[ORM\Column(type: 'integer', options: ['default' => 0])]
    public int $failureCount;

    #[ORM\Column(type: 'string', length: 32, nullable: true)]
    public ?string $pausedReason = null;

    #[ORM\Column(type: 'integer', options: ['default' => 1])]
    public int $version;

    #[ORM\Column(type: 'string', length: 64)]
    public string $createdBy;

    #[ORM\Column(type: 'datetime_immutable')]
    public \DateTimeImmutable $createdAt;

    #[ORM\Column(type: 'datetime_immutable')]
    public \DateTimeImmutable $updatedAt;

    #[ORM\Column(type: 'datetime_immutable', nullable: true)]
    public ?\DateTimeImmutable $deletedAt = null;
}
