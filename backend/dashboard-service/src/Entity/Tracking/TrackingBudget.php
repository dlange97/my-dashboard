<?php

declare(strict_types=1);

namespace App\Entity\Tracking;

use Doctrine\ORM\Mapping as ORM;

/** Schema mapping only: every read and write goes through App\Tracking\TrackingStore (DBAL, explicit instance_id). */
#[ORM\Entity]
#[ORM\Table(name: 'tracking_budget')]
class TrackingBudget
{
    #[ORM\Id]
    #[ORM\Column(type: 'string', length: 36)]
    public string $instanceId;

    #[ORM\Id]
    #[ORM\Column(type: 'string', length: 7)]
    public string $month;

    #[ORM\Column(type: 'bigint', options: ['default' => 0])]
    public int $reservedMicro;

    #[ORM\Column(type: 'bigint', options: ['default' => 0])]
    public int $spentMicro;
}
