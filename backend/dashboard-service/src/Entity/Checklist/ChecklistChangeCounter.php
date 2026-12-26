<?php

declare(strict_types=1);

namespace App\Entity\Checklist;

use Doctrine\ORM\Mapping as ORM;

/**
 * Per-instance sequence of the change log (SR-C13). A writer increments `last_seq` inside its transaction; the row
 * lock lasts until commit, so sequence numbers of an instance are committed in order and a reader never skips one.
 * `purged_through_seq`: highest seq removed by the 90-day retention (older cursors need a full resync).
 */
#[ORM\Entity]
#[ORM\Table(name: 'checklist_change_counter')]
class ChecklistChangeCounter
{
    public function __construct(
        #[ORM\Id]
        #[ORM\Column(type: 'string', length: 36)]
        private string $instanceId,
        #[ORM\Column(type: 'bigint', options: ['default' => 0])]
        private string $lastSeq = '0',
        #[ORM\Column(type: 'bigint', options: ['default' => 0])]
        private string $purgedThroughSeq = '0',
    ) {
    }

    public function getInstanceId(): string
    {
        return $this->instanceId;
    }

    public function getLastSeq(): string
    {
        return $this->lastSeq;
    }

    public function getPurgedThroughSeq(): string
    {
        return $this->purgedThroughSeq;
    }
}
