<?php

declare(strict_types=1);

namespace App\Entity\Tracking;

use Doctrine\ORM\Mapping as ORM;

/** Schema mapping only: every read and write goes through App\Tracking\TrackingStore (DBAL, explicit instance_id). */
#[ORM\Entity]
#[ORM\Table(name: 'tracking_topic_seen')]
#[ORM\Index(name: 'idx_tracking_seen_instance', columns: ['instance_id'])]
class TrackingTopicSeen
{
    #[ORM\Id]
    #[ORM\Column(type: 'string', length: 36)]
    public string $topicId;

    #[ORM\Id]
    #[ORM\Column(type: 'string', length: 64)]
    public string $userId;

    #[ORM\Column(type: 'string', length: 36)]
    public string $instanceId;

    #[ORM\Column(type: 'datetime_immutable')]
    public \DateTimeImmutable $seenAt;
}
