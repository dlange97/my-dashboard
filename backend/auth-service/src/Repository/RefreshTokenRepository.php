<?php

declare(strict_types=1);

namespace App\Repository;

use App\Entity\RefreshToken;
use App\Entity\User;
use Doctrine\Bundle\DoctrineBundle\Repository\ServiceEntityRepository;
use Doctrine\Persistence\ManagerRegistry;

/**
 * @extends ServiceEntityRepository<RefreshToken>
 */
class RefreshTokenRepository extends ServiceEntityRepository
{
    public function __construct(ManagerRegistry $registry)
    {
        parent::__construct($registry, RefreshToken::class);
    }

    public function findOneByHash(string $tokenHash): ?RefreshToken
    {
        return $this->findOneBy(['tokenHash' => $tokenHash]);
    }

    public function save(RefreshToken $token): void
    {
        $em = $this->getEntityManager();
        $em->persist($token);
        $em->flush();
    }

    /**
     * Atomically marks the token as used. Returns false when another request already used
     * (or revoked) it, which is treated as reuse by the caller.
     */
    public function markUsed(RefreshToken $token, \DateTimeImmutable $now): bool
    {
        $affected = $this->getEntityManager()->createQueryBuilder()
            ->update(RefreshToken::class, 't')
            ->set('t.usedAt', ':now')
            ->where('t.id = :id')
            ->andWhere('t.usedAt IS NULL')
            ->andWhere('t.revokedAt IS NULL')
            ->setParameter('now', $now)
            ->setParameter('id', $token->getId())
            ->getQuery()
            ->execute();

        return (int) $affected === 1;
    }

    public function revokeFamily(string $familyId, \DateTimeImmutable $now): int
    {
        return (int) $this->getEntityManager()->createQueryBuilder()
            ->update(RefreshToken::class, 't')
            ->set('t.revokedAt', ':now')
            ->where('t.familyId = :familyId')
            ->andWhere('t.revokedAt IS NULL')
            ->setParameter('now', $now)
            ->setParameter('familyId', $familyId)
            ->getQuery()
            ->execute();
    }

    /** SEC-14: ends every session of the user (all families), e.g. on deactivation. */
    public function revokeAllForUser(User $user, \DateTimeImmutable $now): int
    {
        return (int) $this->getEntityManager()->createQueryBuilder()
            ->update(RefreshToken::class, 't')
            ->set('t.revokedAt', ':now')
            ->where('t.user = :user')
            ->andWhere('t.revokedAt IS NULL')
            ->setParameter('now', $now)
            ->setParameter('user', $user)
            ->getQuery()
            ->execute();
    }

    /** Deletes tokens that expired or were revoked before $before. */
    public function purge(\DateTimeImmutable $before): int
    {
        return (int) $this->getEntityManager()->createQueryBuilder()
            ->delete(RefreshToken::class, 't')
            ->where('t.expiresAt < :before')
            ->orWhere('t.revokedAt < :before')
            ->setParameter('before', $before)
            ->getQuery()
            ->execute();
    }
}
