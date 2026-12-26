<?php

declare(strict_types=1);

namespace App\Repository;

use App\Entity\AccessRequest;
use Doctrine\Bundle\DoctrineBundle\Repository\ServiceEntityRepository;
use Doctrine\Persistence\ManagerRegistry;

/**
 * @extends ServiceEntityRepository<AccessRequest>
 */
class AccessRequestRepository extends ServiceEntityRepository
{
    public function __construct(ManagerRegistry $registry)
    {
        parent::__construct($registry, AccessRequest::class);
    }

    public function save(AccessRequest $request): void
    {
        $this->getEntityManager()->persist($request);
        $this->getEntityManager()->flush();
    }

    public function countPending(string $instanceId, \DateTimeImmutable $since): int
    {
        return (int) $this->createQueryBuilder('r')
            ->select('COUNT(r.id)')
            ->where('r.instanceId = :instanceId')
            ->andWhere('r.status = :status')
            ->andWhere('r.createdAt >= :since')
            ->setParameter('instanceId', $instanceId)
            ->setParameter('status', AccessRequest::STATUS_PENDING)
            ->setParameter('since', $since)
            ->getQuery()
            ->getSingleScalarResult();
    }

    public function hasPendingSince(string $instanceId, string $email, \DateTimeImmutable $since): bool
    {
        return (int) $this->createQueryBuilder('r')
            ->select('COUNT(r.id)')
            ->where('r.instanceId = :instanceId')
            ->andWhere('r.email = :email')
            ->andWhere('r.status = :status')
            ->andWhere('r.createdAt >= :since')
            ->setParameter('instanceId', $instanceId)
            ->setParameter('email', $email)
            ->setParameter('status', AccessRequest::STATUS_PENDING)
            ->setParameter('since', $since)
            ->getQuery()
            ->getSingleScalarResult() > 0;
    }

    public function purgeOlderThan(\DateTimeImmutable $before): int
    {
        return (int) $this->createQueryBuilder('r')
            ->delete()
            ->where('r.createdAt < :before')
            ->setParameter('before', $before)
            ->getQuery()
            ->execute();
    }
}
