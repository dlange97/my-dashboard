<?php

declare(strict_types=1);

namespace App\Repository;

use App\Entity\AiIntegrationAudit;
use Doctrine\Bundle\DoctrineBundle\Repository\ServiceEntityRepository;
use Doctrine\Persistence\ManagerRegistry;

/**
 * @extends ServiceEntityRepository<AiIntegrationAudit>
 */
class AiIntegrationAuditRepository extends ServiceEntityRepository
{
    public function __construct(ManagerRegistry $registry)
    {
        parent::__construct($registry, AiIntegrationAudit::class);
    }

    /** @return list<AiIntegrationAudit> newest first, only the given instance */
    public function findForInstance(string $instanceId, int $limit, int $offset): array
    {
        return array_values($this->findBy(['instanceId' => $instanceId], ['occurredAt' => 'DESC', 'id' => 'DESC'], $limit, $offset));
    }

    public function countForInstance(string $instanceId): int
    {
        return $this->count(['instanceId' => $instanceId]);
    }
}
