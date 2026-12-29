<?php

declare(strict_types=1);

namespace App\Entity\Checklist;

use Doctrine\ORM\Mapping as ORM;

/**
 * C-backend-fix2 (N3): run events recorded by one participant, the per-user quota of a shared run
 * (OpHandler::MAX_RUN_EVENTS_PER_USER). Maintained in SQL by the sync (atomic conditional UPDATE under the run lock);
 * deleted with the run.
 */
#[ORM\Entity]
#[ORM\Table(name: 'checklist_run_user_quota')]
#[ORM\Index(name: 'idx_cl_run_quota_instance', columns: ['instance_id'])]
class ChecklistRunUserQuota
{
    #[ORM\Column(type: 'integer', options: ['default' => 0])]
    private int $eventCount = 0;

    public function __construct(
        #[ORM\Id]
        #[ORM\ManyToOne(targetEntity: ChecklistRun::class)]
        #[ORM\JoinColumn(name: 'run_id', referencedColumnName: 'id', nullable: false, onDelete: 'CASCADE')]
        private ChecklistRun $run,
        #[ORM\Id]
        #[ORM\Column(type: 'string', length: 64)]
        private string $userId,
        #[ORM\Column(type: 'string', length: 36)]
        private string $instanceId,
    ) {
    }

    public function getRun(): ChecklistRun
    {
        return $this->run;
    }

    public function getUserId(): string
    {
        return $this->userId;
    }

    public function getInstanceId(): string
    {
        return $this->instanceId;
    }

    public function getEventCount(): int
    {
        return $this->eventCount;
    }
}
