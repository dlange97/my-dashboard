<?php

declare(strict_types=1);

namespace App\Entity\Tracking;

use Doctrine\ORM\Mapping as ORM;

/** Schema mapping only: every read and write goes through App\Tracking\TrackingStore (DBAL, explicit instance_id). */
#[ORM\Entity]
#[ORM\Table(name: 'tracking_settings')]
class TrackingSettings
{
    #[ORM\Id]
    #[ORM\Column(type: 'string', length: 36)]
    public string $instanceId;

    /** @var array<mixed>|null */
    #[ORM\Column(type: 'json', nullable: true)]
    public ?array $providerOrder = null;

    #[ORM\Column(type: 'bigint', nullable: true)]
    public ?int $monthlyLimitMicro = null;

    /** @var array<mixed>|null Free providers whose account has billing switched on. */
    #[ORM\Column(type: 'json', nullable: true)]
    public ?array $billedProviders = null;

    #[ORM\Column(type: 'datetime_immutable')]
    public \DateTimeImmutable $updatedAt;
}
