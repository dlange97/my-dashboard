<?php

declare(strict_types=1);

namespace App\Repository;

use App\Entity\UserInvite;
use App\Traits\SaveRemoveTrait;
use Doctrine\Bundle\DoctrineBundle\Repository\ServiceEntityRepository;
use Doctrine\Persistence\ManagerRegistry;

/**
 * @extends ServiceEntityRepository<UserInvite>
 */
class UserInviteRepository extends ServiceEntityRepository
{
    use SaveRemoveTrait;

    public function __construct(ManagerRegistry $registry)
    {
        parent::__construct($registry, UserInvite::class);
    }

    public function findByTokenHash(string $tokenHash): ?UserInvite
    {
        return $this->findOneBy(['tokenHash' => $tokenHash]);
    }

    public function findPendingByUserId(string $userId): ?UserInvite
    {
        return $this->findOneBy([
            'userId' => $userId,
            'status' => UserInvite::STATUS_PENDING,
        ]);
    }

    /** Revokes every pending invitation of the user (reissue, deactivation: SEC-14). */
    public function revokeAllPending(string $userId): int
    {
        return (int) $this->getEntityManager()->createQueryBuilder()
            ->update(UserInvite::class, 'i')
            ->set('i.status', ':revoked')
            ->where('i.userId = :userId')
            ->andWhere('i.status = :pending')
            ->setParameter('revoked', UserInvite::STATUS_REVOKED)
            ->setParameter('pending', UserInvite::STATUS_PENDING)
            ->setParameter('userId', $userId)
            ->getQuery()
            ->execute();
    }
}
