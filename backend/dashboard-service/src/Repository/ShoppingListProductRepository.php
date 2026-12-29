<?php

declare(strict_types=1);

namespace App\Repository;

use App\Entity\ShoppingListProduct;
use App\Traits\SaveRemoveTrait;
use Doctrine\Bundle\DoctrineBundle\Repository\ServiceEntityRepository;
use Doctrine\ORM\Query;
use Doctrine\Persistence\ManagerRegistry;

/**
 * @extends ServiceEntityRepository<ShoppingListProduct>
 */
class ShoppingListProductRepository extends ServiceEntityRepository
{
    use SaveRemoveTrait;

    public function __construct(ManagerRegistry $registry)
    {
        parent::__construct($registry, ShoppingListProduct::class);
    }

    /**
     * The newest categorized products of the lists OWNED by `$ownerId` in one instance (history behind the
     * category suggestion, SR-1/SR-5).
     *
     * Scope, all explicit in the query (never rely on the ORM filters alone): the list's owner is the
     * caller (so no lists merely shared with the caller), the instance is the requested one on both the
     * list and the product (so no `instance_id IS NULL` rows and no other instance), lists in the trash are
     * excluded. One bounded query: `ORDER BY id DESC LIMIT n`, no LIKE, no per-product queries.
     *
     * @return list<array{name: string, category: string}>
     */
    public function findRecentCategorizedByOwner(string $ownerId, string $instanceId, int $limit): array
    {
        if ($ownerId === '' || $instanceId === '' || $limit < 1) {
            return [];
        }

        /** @var list<array{name: string, category: string}> $rows */
        $rows = $this->createHistoryQuery($ownerId, $instanceId, $limit)->getResult();

        return $rows;
    }

    /**
     * The history query itself (public so that tests can EXPLAIN it).
     *
     * @return Query<array-key, mixed>
     */
    public function createHistoryQuery(string $ownerId, string $instanceId, int $limit): Query
    {
        return $this->getEntityManager()
            ->createQuery(
                'SELECT p.name AS name, p.category AS category
                 FROM ' . ShoppingListProduct::class . ' p
                 JOIN p.shoppingList l
                 WHERE l.ownerId = :owner
                   AND l.instanceId = :instance
                   AND p.instanceId = :instance
                   AND l.deletedAt IS NULL
                   AND p.category IS NOT NULL
                 ORDER BY p.id DESC',
            )
            ->setParameter('owner', $ownerId)
            ->setParameter('instance', $instanceId)
            ->setMaxResults($limit);
    }
}
