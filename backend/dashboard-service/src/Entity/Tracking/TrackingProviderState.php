<?php

declare(strict_types=1);

namespace App\Entity\Tracking;

use Doctrine\ORM\Mapping as ORM;

/** Schema mapping only: every read and write goes through App\Tracking\TrackingStore (DBAL, explicit instance_id). */
#[ORM\Entity]
#[ORM\Table(name: 'tracking_provider_state')]
class TrackingProviderState
{
    #[ORM\Id]
    #[ORM\Column(type: 'string', length: 36)]
    public string $instanceId;

    #[ORM\Id]
    #[ORM\Column(type: 'string', length: 16)]
    public string $provider;

    #[ORM\Column(type: 'datetime_immutable', nullable: true)]
    public ?\DateTimeImmutable $blockedUntil = null;

    #[ORM\Column(type: 'string', length: 32, nullable: true)]
    public ?string $reason = null;

    #[ORM\Column(type: 'string', length: 10, nullable: true)]
    public ?string $day = null;

    #[ORM\Column(type: 'integer', options: ['default' => 0])]
    public int $dayCount;

    #[ORM\Column(type: 'string', length: 7, nullable: true)]
    public ?string $month = null;

    #[ORM\Column(type: 'integer', options: ['default' => 0])]
    public int $monthCount;

    #[ORM\Column(type: 'datetime_immutable')]
    public \DateTimeImmutable $updatedAt;
}
