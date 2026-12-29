<?php

declare(strict_types=1);

namespace App\Entity\Tracking;

use Doctrine\ORM\Mapping as ORM;

/** Schema mapping only: every read and write goes through App\Tracking\TrackingStore (DBAL, explicit instance_id). */
#[ORM\Entity]
#[ORM\Table(name: 'tracking_price_point')]
#[ORM\Index(name: 'idx_tracking_price_result', columns: ['instance_id', 'result_id', 'seen_at'])]
#[ORM\Index(name: 'idx_tracking_price_topic', columns: ['topic_id'])]
class TrackingPricePoint
{
    #[ORM\Id]
    #[ORM\Column(type: 'string', length: 36)]
    public string $id;

    #[ORM\Column(type: 'string', length: 36)]
    public string $instanceId;

    #[ORM\Column(type: 'string', length: 36)]
    public string $topicId;

    #[ORM\Column(type: 'string', length: 36)]
    public string $resultId;

    #[ORM\Column(type: 'float')]
    public float $price;

    #[ORM\Column(type: 'string', length: 3)]
    public string $currency;

    #[ORM\Column(type: 'string', length: 16)]
    public string $provider;

    #[ORM\Column(type: 'datetime_immutable')]
    public \DateTimeImmutable $seenAt;
}
