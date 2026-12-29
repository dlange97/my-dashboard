<?php

declare(strict_types=1);

namespace App\Entity\Tracking;

use Doctrine\ORM\Mapping as ORM;

/** Schema mapping only: every read and write goes through App\Tracking\TrackingStore (DBAL, explicit instance_id). */
#[ORM\Entity]
#[ORM\Table(name: 'tracking_result')]
#[ORM\Index(name: 'idx_tracking_result_topic', columns: ['instance_id', 'topic_id', 'state'])]
#[ORM\UniqueConstraint(name: 'uniq_tracking_result_url', columns: ['topic_id', 'url_hash'])]
class TrackingResult
{
    #[ORM\Id]
    #[ORM\Column(type: 'string', length: 36)]
    public string $id;

    #[ORM\Column(type: 'string', length: 36)]
    public string $instanceId;

    #[ORM\Column(type: 'string', length: 36)]
    public string $topicId;

    #[ORM\Column(type: 'string', length: 2048)]
    public string $url;

    #[ORM\Column(type: 'string', length: 64)]
    public string $urlHash;

    #[ORM\Column(type: 'string', length: 255)]
    public string $domain;

    #[ORM\Column(type: 'string', length: 200)]
    public string $title;

    #[ORM\Column(type: 'string', length: 10)]
    public string $kind;

    #[ORM\Column(type: 'float', nullable: true)]
    public ?float $price = null;

    #[ORM\Column(type: 'string', length: 3, nullable: true)]
    public ?string $currency = null;

    #[ORM\Column(type: 'float', nullable: true)]
    public ?float $areaM2 = null;

    #[ORM\Column(type: 'smallint', nullable: true)]
    public ?int $rooms = null;

    #[ORM\Column(type: 'string', length: 120, nullable: true)]
    public ?string $location = null;

    #[ORM\Column(type: 'string', length: 32, nullable: true)]
    public ?string $publishedAt = null;

    #[ORM\Column(type: 'string', length: 16)]
    public string $provider;

    #[ORM\Column(type: 'string', length: 8)]
    public string $state;

    #[ORM\Column(type: 'datetime_immutable')]
    public \DateTimeImmutable $firstSeenAt;

    #[ORM\Column(type: 'datetime_immutable')]
    public \DateTimeImmutable $lastSeenAt;

    #[ORM\Column(type: 'string', length: 36)]
    public string $firstRunId;

    /** Price before the last change, in the same currency. */
    #[ORM\Column(type: 'float', nullable: true)]
    public ?float $previousPrice = null;

    #[ORM\Column(type: 'datetime_immutable', nullable: true)]
    public ?\DateTimeImmutable $priceChangedAt = null;

    #[ORM\Column(type: 'string', length: 12, nullable: true)]
    public ?string $status = null;

    #[ORM\Column(type: 'string', length: 1000, nullable: true)]
    public ?string $note = null;

    #[ORM\Column(type: 'string', length: 64, nullable: true)]
    public ?string $annotatedBy = null;

    #[ORM\Column(type: 'datetime_immutable', nullable: true)]
    public ?\DateTimeImmutable $annotatedAt = null;

    #[ORM\Column(type: 'integer', options: ['default' => 0])]
    public int $annotationVersion;

    /** Since when it is hidden; its note and prices are kept for 90 days from then. */
    #[ORM\Column(type: 'datetime_immutable', nullable: true)]
    public ?\DateTimeImmutable $hiddenAt = null;
}
