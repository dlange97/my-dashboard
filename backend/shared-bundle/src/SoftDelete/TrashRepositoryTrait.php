<?php

declare(strict_types=1);

namespace MyDashboard\Shared\SoftDelete;

/**
 * Trash queries for a ServiceEntityRepository of a SoftDeletableInterface entity with `ownerId`.
 * Only the owner sees (and restores) their trash, also for shared resources.
 */
trait TrashRepositoryTrait
{
    /**
     * @return array{items: list<object>, total: int}
     */
    public function findTrashPageByOwner(string $ownerId, int $limit, int $offset): array
    {
        return SoftDeleteFilter::withoutFilter($this->getEntityManager(), function () use ($ownerId, $limit, $offset): array {
            $total = (int) $this->createQueryBuilder('t')
                ->select('COUNT(t.id)')
                ->andWhere('t.ownerId = :ownerId')
                ->andWhere('t.deletedAt IS NOT NULL')
                ->setParameter('ownerId', $ownerId)
                ->getQuery()
                ->getSingleScalarResult();

            /** @var list<object> $items */
            $items = $this->createQueryBuilder('t')
                ->andWhere('t.ownerId = :ownerId')
                ->andWhere('t.deletedAt IS NOT NULL')
                ->setParameter('ownerId', $ownerId)
                ->orderBy('t.deletedAt', 'DESC')
                ->addOrderBy('t.id', 'DESC')
                ->setMaxResults($limit)
                ->setFirstResult($offset)
                ->getQuery()
                ->getResult();

            return ['items' => $items, 'total' => $total];
        });
    }

    public function findInTrashOfOwner(int $id, string $ownerId): ?object
    {
        return SoftDeleteFilter::withoutFilter($this->getEntityManager(), function () use ($id, $ownerId): ?object {
            $result = $this->createQueryBuilder('t')
                ->andWhere('t.id = :id')
                ->andWhere('t.ownerId = :ownerId')
                ->andWhere('t.deletedAt IS NOT NULL')
                ->setParameter('id', $id)
                ->setParameter('ownerId', $ownerId)
                ->getQuery()
                ->getOneOrNullResult();

            return is_object($result) ? $result : null;
        });
    }
}
