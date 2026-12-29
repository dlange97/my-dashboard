<?php

declare(strict_types=1);

namespace App\Repository;

use App\Entity\UserDeactivationOutbox;
use Doctrine\Bundle\DoctrineBundle\Repository\ServiceEntityRepository;
use Doctrine\Persistence\ManagerRegistry;

/**
 * @extends ServiceEntityRepository<UserDeactivationOutbox>
 */
class UserDeactivationOutboxRepository extends ServiceEntityRepository
{
    public function __construct(ManagerRegistry $registry)
    {
        parent::__construct($registry, UserDeactivationOutbox::class);
    }

    /** @return list<UserDeactivationOutbox> rows whose next attempt is due, oldest first */
    public function findDue(int $now, int $limit): array
    {
        /** @var list<UserDeactivationOutbox> $rows */
        $rows = $this->createQueryBuilder('o')
            ->where('o.nextAttemptAt <= :now')
            ->setParameter('now', $now)
            ->orderBy('o.id', 'ASC')
            ->setMaxResults($limit)
            ->getQuery()
            ->getResult();

        return $rows;
    }

    /**
     * Pending rows and the age (seconds) of the oldest one, for the relay summary and alerting.
     *
     * @return array{pending: int, oldestAgeSeconds: int}
     */
    public function backlog(int $now): array
    {
        $row = $this->getEntityManager()->getConnection()->fetchAssociative(
            'SELECT COUNT(*) AS pending, MIN(created_at) AS oldest FROM user_deactivation_outbox',
        );
        $pending = is_array($row) ? (int) $row['pending'] : 0;
        $oldest = is_array($row) && $row['oldest'] !== null ? (int) $row['oldest'] : $now;

        return ['pending' => $pending, 'oldestAgeSeconds' => max(0, $now - $oldest)];
    }
}
