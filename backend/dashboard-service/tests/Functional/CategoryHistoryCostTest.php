<?php

declare(strict_types=1);

namespace App\Tests\Functional;

use App\Repository\ShoppingListProductRepository;
use App\Shopping\ShoppingCategorySuggester;

/**
 * SR-5 / T9: the history query is bounded and uses indexes on a table of 20 000 products.
 */
final class CategoryHistoryCostTest extends DashboardWebTestCase
{
    private const OWNER = 'owner-cost';

    public function testHistoryQueryIsBoundedAndIndexed(): void
    {
        $connection = $this->em()->getConnection();
        $this->seed20kProducts();

        $repository = static::getContainer()->get(ShoppingListProductRepository::class);
        $started = microtime(true);
        $rows = $repository->findRecentCategorizedByOwner(self::OWNER, self::INSTANCE_A, ShoppingCategorySuggester::HISTORY_LIMIT);
        $elapsed = microtime(true) - $started;

        self::assertCount(500, $rows, 'never more rows than the limit');
        self::assertLessThan(1.0, $elapsed, 'a bounded query on 20 000 products');
        self::assertSame([], $repository->findRecentCategorizedByOwner(self::OWNER, self::INSTANCE_A, 0));
        self::assertSame([], $repository->findRecentCategorizedByOwner('', self::INSTANCE_A, 10));
        self::assertSame([], $repository->findRecentCategorizedByOwner(self::OWNER, '', 10));

        // Only this owner's own rows, in this instance.
        $ownerRows = (int) $connection->fetchOne('SELECT COUNT(*) FROM shopping_list_product p JOIN shopping_list l ON l.id = p.shopping_list_id WHERE l.owner_id = ?', [self::OWNER]);
        self::assertGreaterThan(500, $ownerRows);
        self::assertGreaterThan(10_000, (int) $connection->fetchOne('SELECT COUNT(*) FROM shopping_list_product'));

        // EXPLAIN: no full scan of shopping_list_product, no filesort of the whole table.
        $query = $repository->createHistoryQuery(self::OWNER, self::INSTANCE_A, ShoppingCategorySuggester::HISTORY_LIMIT);
        $sql = $query->getSQL();
        self::assertIsString($sql);
        self::assertStringNotContainsStringIgnoringCase('LIKE', $sql);
        self::assertStringContainsStringIgnoringCase('LIMIT 500', $sql);
        $values = [self::OWNER, self::INSTANCE_A, self::INSTANCE_A];
        // FORMAT=TRADITIONAL: MySQL 9 returns a TREE by default.
        $explainSql = 'EXPLAIN FORMAT=TRADITIONAL ' . preg_replace_callback('/\?/', static function () use (&$values, $connection): string {
            return $connection->quote((string) array_shift($values));
        }, $sql);
        self::assertSame([], $values, 'three bound parameters');

        $plan = $connection->fetchAllAssociative($explainSql);
        self::assertNotSame([], $plan);
        foreach ($plan as $step) {
            self::assertNotSame('ALL', $step['type'], 'full table scan of ' . $step['table'] . ': ' . json_encode($plan));
            self::assertNotNull($step['key'], 'no index used for ' . $step['table'] . ': ' . json_encode($plan));
        }
    }

    public function testSuggesterReadsAtMostTheHistoryWindow(): void
    {
        $this->seed20kProducts();
        $suggester = static::getContainer()->get(ShoppingCategorySuggester::class);

        $started = microtime(true);
        $suggestion = $suggester->suggest('produkt 7', self::OWNER, self::INSTANCE_A);

        self::assertLessThan(1.0, microtime(true) - $started);
        self::assertSame('history', $suggestion->source);
    }

    private function seed20kProducts(): void
    {
        $connection = $this->em()->getConnection();
        $now = '2026-12-16 10:00:00';
        $shared = ['owner-cost' => 4, 'other-1' => 20, 'other-2' => 20];

        $listIds = [];
        foreach ($shared as $owner => $lists) {
            for ($i = 0; $i < $lists; ++$i) {
                $connection->insert('shopping_list', [
                    'owner_id' => $owner, 'name' => 'L' . $i, 'created_at' => $now, 'updated_at' => $now,
                    'status' => 'active', 'shared_with_user_ids' => '[]', 'instance_id' => self::INSTANCE_A,
                ]);
                $listIds[$owner][] = (int) $connection->lastInsertId();
            }
        }

        // 20 000 products: 4 000 for the owner (all categorized), 16 000 for other users.
        $plan = [self::OWNER => 4000, 'other-1' => 8000, 'other-2' => 8000];
        foreach ($plan as $owner => $count) {
            $ids = $listIds[$owner];
            for ($offset = 0; $offset < $count; $offset += 1000) {
                $values = [];
                for ($i = $offset; $i < min($count, $offset + 1000); ++$i) {
                    $values[] = sprintf(
                        '(%d, %s, 1, 0, %s, 0, %s, %s, %s)',
                        $ids[$i % count($ids)],
                        $connection->quote('produkt ' . ($i % 40)),
                        $connection->quote('dairy'),
                        $connection->quote($now),
                        $connection->quote($now),
                        $connection->quote(self::INSTANCE_A),
                    );
                }
                $connection->executeStatement('INSERT INTO shopping_list_product (shopping_list_id, name, qty, position, category, bought, created_at, updated_at, instance_id) VALUES ' . implode(',', $values));
            }
        }
        $connection->fetchAllAssociative('ANALYZE TABLE shopping_list_product');
        $connection->fetchAllAssociative('ANALYZE TABLE shopping_list');
    }
}
