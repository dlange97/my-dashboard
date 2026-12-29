<?php

declare(strict_types=1);

namespace App\Repository;

use App\Ai\AiProvider;
use App\Entity\AiIntegration;
use Doctrine\Bundle\DoctrineBundle\Repository\ServiceEntityRepository;
use Doctrine\Persistence\ManagerRegistry;

/**
 * Every query names the instance explicitly (SR-3), whatever the `instance` SQL filter does.
 *
 * @extends ServiceEntityRepository<AiIntegration>
 */
class AiIntegrationRepository extends ServiceEntityRepository
{
    public function __construct(ManagerRegistry $registry)
    {
        parent::__construct($registry, AiIntegration::class);
    }

    public function findOneForInstance(string $instanceId, AiProvider $provider): ?AiIntegration
    {
        return $this->findOneBy(['instanceId' => $instanceId, 'provider' => $provider]);
    }

    /** @return list<AiIntegration> */
    public function findAllForInstance(string $instanceId): array
    {
        return array_values($this->findBy(['instanceId' => $instanceId]));
    }
}
