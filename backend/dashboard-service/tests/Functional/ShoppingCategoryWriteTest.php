<?php

declare(strict_types=1);

namespace App\Tests\Functional;

use App\Service\ShoppingListService;
use App\Shopping\ShoppingCategory;
use App\Shopping\ShoppingCategorySuggester;
use Symfony\Component\HttpFoundation\Response;

/**
 * Writing categories and `categoryOrder` (SR-7..SR-12; threat-model tests T11-T15): strict validation on every
 * write path (422, never 500), legacy values, permissions, limits and the query budget of write paths.
 */
final class ShoppingCategoryWriteTest extends DashboardWebTestCase
{
    private const LISTS = '/dashboard/shopping-lists';

    /** @return iterable<string, array{mixed}> */
    public static function invalidCategories(): iterable
    {
        yield 'capitalized' => ['Dairy'];
        yield 'leading space' => [' dairy'];
        yield 'trailing space' => ['dairy '];
        yield 'NUL suffix' => ["dairy\u{0000}"];
        yield 'script' => ['<script>alert(1)</script>'];
        yield '51 characters' => [str_repeat('a', 51)];
        yield 'polish label' => ['Nabiał'];
        yield 'empty string' => [''];
        yield 'number' => [5];
        yield 'list' => [['dairy']];
        yield 'object' => [['a' => 'dairy']];
        yield 'true' => [true];
        yield 'false' => [false];
    }

    /** @return iterable<string, array{mixed}> */
    public static function invalidOrders(): iterable
    {
        yield '13 items' => [[...ShoppingCategory::values(), 'dairy']];
        yield 'duplicate' => [['dairy', 'meat', 'dairy']];
        yield 'unknown key' => [['dairy', 'nope']];
        yield 'capitalized key' => [['Dairy']];
        yield 'nested list' => [[['dairy']]];
        yield 'object' => [['a' => 'dairy']];
        yield 'number' => [5];
        yield 'string' => ['dairy'];
        yield 'true' => [true];
        yield 'null element' => [['dairy', null]];
        yield 'number element' => [[5]];
        yield 'proto key' => [['__proto__']];
        yield 'html key' => [['<img src=x onerror=alert(1)>']];
        yield 'NUL key' => [["dairy\u{0000}"]];
        yield '10000 items' => [array_fill(0, 10_000, 'dairy')];
    }

    /**
     * @param array<string, mixed> $extra
     * @return array<string, mixed>
     */
    private function newList(string $owner, array $extra = []): array
    {
        $response = $this->api('POST', self::LISTS, $this->token($owner), ['name' => 'Groceries', 'products' => [['name' => 'Milk', 'category' => 'dairy']]] + $extra);
        self::assertSame(201, $response->getStatusCode(), (string) $response->getContent());

        return $this->json($response);
    }

    private function assertProblem422(Response $response, string $pathEnd, string $label): void
    {
        self::assertSame(422, $response->getStatusCode(), $label . ': ' . substr((string) $response->getContent(), 0, 300));
        self::assertSame('application/problem+json', $response->headers->get('Content-Type'), $label);
        $paths = array_column($this->json($response)['violations'] ?? [], 'propertyPath');
        self::assertNotSame([], array_filter($paths, static fn(string $p): bool => str_ends_with($p, $pathEnd) || str_contains($p, $pathEnd . '[')), $label . ': ' . implode(',', $paths));
    }

    private function dbOrder(int $listId): ?string
    {
        $value = $this->em()->getConnection()->fetchOne('SELECT category_order FROM shopping_list WHERE id = ?', [$listId]);

        return $value === false || $value === null ? null : (string) $value;
    }

    // ── T11 (SR-7): category matrix on every write path ───────────────────────

    public function testInvalidCategoryIs422OnEveryWritePathAndNothingIsSaved(): void
    {
        $owner = 'owner-cat';
        $token = $this->token($owner);
        $list = $this->newList($owner);
        $productId = $list['products'][0]['id'];

        foreach (self::invalidCategories() as $label => [$value]) {
            $create = $this->api('POST', self::LISTS, $token, ['name' => 'X', 'products' => [['name' => 'a', 'category' => $value]]]);
            $this->assertProblem422($create, 'category', 'create ' . $label);

            $put = $this->api('PUT', self::LISTS . '/' . $list['id'], $token, ['products' => [['name' => 'b', 'category' => $value]]]);
            $this->assertProblem422($put, 'category', 'put ' . $label);

            $patchList = $this->api('PATCH', self::LISTS . '/' . $list['id'], $token, ['products' => [['name' => 'b', 'category' => $value]]]);
            $this->assertProblem422($patchList, 'category', 'patch list ' . $label);

            $add = $this->api('POST', self::LISTS . '/' . $list['id'] . '/products', $token, ['name' => 'c', 'category' => $value]);
            $this->assertProblem422($add, 'category', 'add product ' . $label);

            $patch = $this->api('PATCH', self::LISTS . '/' . $list['id'] . '/products/' . $productId, $token, ['category' => $value]);
            $this->assertProblem422($patch, 'category', 'patch product ' . $label);
        }

        // Nothing was written by any rejected request.
        $current = $this->json($this->api('GET', self::LISTS . '/' . $list['id'], $token));
        self::assertCount(1, $current['products']);
        self::assertSame('Milk', $current['products'][0]['name']);
        self::assertSame('dairy', $current['products'][0]['category']);
        self::assertCount(1, $this->json($this->api('GET', self::LISTS, $token)), 'no list was created by a rejected POST');
    }

    public function testEveryValidCategoryAndNullAreAcceptedOnEveryPath(): void
    {
        $owner = 'owner-valid';
        $token = $this->token($owner);
        $list = $this->newList($owner);

        foreach ([...ShoppingCategory::values(), null] as $value) {
            $put = $this->api('PUT', self::LISTS . '/' . $list['id'], $token, ['products' => [['name' => 'p', 'category' => $value]]]);
            self::assertSame(200, $put->getStatusCode(), (string) $put->getContent());
            self::assertSame($value, $this->json($put)['products'][0]['category']);

            $add = $this->api('POST', self::LISTS . '/' . $list['id'] . '/products', $token, ['name' => 'q', 'category' => $value]);
            self::assertSame(201, $add->getStatusCode());
            self::assertSame($value, $this->json($add)['category']);

            $patch = $this->api('PATCH', self::LISTS . '/' . $list['id'] . '/products/' . $this->json($add)['id'], $token, ['category' => $value]);
            self::assertSame(200, $patch->getStatusCode());
            self::assertSame($value, $this->json($patch)['category']);
        }

        // An absent category stays absent (null): the server never fills it in.
        $created = $this->json($this->api('POST', self::LISTS, $token, ['name' => 'N', 'products' => [['name' => 'mleko']]]));
        self::assertNull($created['products'][0]['category']);
    }

    // ── T12 (SR-8): legacy free text ──────────────────────────────────────────

    public function testLegacyCategoryIsExposedAsNullAndTheRoundTripStaysValid(): void
    {
        $owner = 'owner-legacy';
        $token = $this->token($owner);
        $list = $this->newList($owner);
        $productId = (int) $list['products'][0]['id'];
        $connection = $this->em()->getConnection();
        $connection->executeStatement("UPDATE shopping_list_product SET category = 'Nabiał' WHERE id = ?", [$productId]);

        $read = $this->json($this->api('GET', self::LISTS . '/' . $list['id'], $token));
        self::assertNull($read['products'][0]['category'], 'free text is exposed as null');
        self::assertSame('Nabiał', $connection->fetchOne('SELECT category FROM shopping_list_product WHERE id = ?', [$productId]), 'the stored value is untouched by reads');

        // A client that sends the response back (the web app does for every edit) must not get a 422.
        $put = $this->api('PUT', self::LISTS . '/' . $list['id'], $token, ['name' => $read['name'], 'products' => $read['products']]);
        self::assertSame(200, $put->getStatusCode(), (string) $put->getContent());

        // Editing another field of a legacy product works and does not trip over the old value.
        $connection->executeStatement("UPDATE shopping_list_product SET category = 'Mięso' WHERE shopping_list_id = ?", [$list['id']]);
        $current = $this->json($this->api('GET', self::LISTS . '/' . $list['id'], $token));
        $patch = $this->api('PATCH', self::LISTS . '/' . $list['id'] . '/products/' . $current['products'][0]['id'], $token, ['name' => 'Oat milk']);
        self::assertSame(200, $patch->getStatusCode(), (string) $patch->getContent());
        self::assertNull($this->json($patch)['category']);

        // Renaming the list does not validate the (untouched) legacy products either.
        $connection->executeStatement("UPDATE shopping_list_product SET category = 'Mięso' WHERE shopping_list_id = ?", [$list['id']]);
        self::assertSame(200, $this->api('PATCH', self::LISTS . '/' . $list['id'], $token, ['name' => 'Renamed'])->getStatusCode());

        // The tick-off endpoint (K8) works on legacy rows too.
        self::assertSame(200, $this->api('PATCH', self::LISTS . '/' . $list['id'] . '/products/' . $current['products'][0]['id'] . '/bought', $token, ['bought' => true])->getStatusCode());
    }

    // ── T13 (SR-9): categoryOrder ─────────────────────────────────────────────

    public function testInvalidCategoryOrderIs422OnEveryPathAndChangesNothing(): void
    {
        $owner = 'owner-order';
        $token = $this->token($owner);
        $list = $this->newList($owner, ['categoryOrder' => ['meat', 'dairy']]);
        self::assertSame(['meat', 'dairy'], $list['categoryOrder']);

        foreach (self::invalidOrders() as $label => [$value]) {
            $create = $this->api('POST', self::LISTS, $token, ['name' => 'X', 'categoryOrder' => $value]);
            $this->assertProblem422($create, 'categoryOrder', 'create ' . $label);

            foreach (['PUT', 'PATCH'] as $method) {
                $response = $this->api($method, self::LISTS . '/' . $list['id'], $token, ['categoryOrder' => $value]);
                $this->assertProblem422($response, 'categoryOrder', $method . ' ' . $label);
            }
        }

        self::assertSame('["meat", "dairy"]', $this->dbOrder((int) $list['id']));
        self::assertCount(1, $this->json($this->api('GET', self::LISTS, $token)), 'no list was created by a rejected POST');
    }

    public function testCategoryOrderRoundTripResetAndAbsentSemantics(): void
    {
        $owner = 'owner-order2';
        $token = $this->token($owner);

        $plain = $this->newList($owner);
        self::assertNull($plain['categoryOrder'], 'default order is null');

        $order = ['frozen', 'dairy', 'other', 'meat'];
        $put = $this->json($this->api('PUT', self::LISTS . '/' . $plain['id'], $token, ['categoryOrder' => $order]));
        self::assertSame($order, $put['categoryOrder']);
        self::assertSame($order, $this->json($this->api('GET', self::LISTS . '/' . $plain['id'], $token))['categoryOrder']);
        self::assertSame($order, $this->json($this->api('GET', self::LISTS, $token))[0]['categoryOrder']);

        // Absent = unchanged.
        self::assertSame($order, $this->json($this->api('PATCH', self::LISTS . '/' . $plain['id'], $token, ['name' => 'Renamed']))['categoryOrder']);
        self::assertSame($order, $this->json($this->api('PUT', self::LISTS . '/' . $plain['id'], $token, ['products' => []]))['categoryOrder']);

        // [] and null reset to the default order.
        self::assertNull($this->json($this->api('PATCH', self::LISTS . '/' . $plain['id'], $token, ['categoryOrder' => []]))['categoryOrder']);
        self::assertNull($this->dbOrder((int) $plain['id']));
        $this->api('PATCH', self::LISTS . '/' . $plain['id'], $token, ['categoryOrder' => $order]);
        self::assertNull($this->json($this->api('PATCH', self::LISTS . '/' . $plain['id'], $token, ['categoryOrder' => null]))['categoryOrder']);

        // All twelve keys in any order are fine; a partial list too.
        $all = array_reverse(ShoppingCategory::values());
        self::assertSame($all, $this->json($this->api('PATCH', self::LISTS . '/' . $plain['id'], $token, ['categoryOrder' => $all]))['categoryOrder']);

        // Create with an order.
        $created = $this->json($this->api('POST', self::LISTS, $token, ['name' => 'Ordered', 'categoryOrder' => ['bakery']]));
        self::assertSame(['bakery'], $created['categoryOrder']);
    }

    public function testDamagedStoredOrderReadsAsDefaultInsteadOfFailing(): void
    {
        $owner = 'owner-damaged';
        $token = $this->token($owner);
        $list = $this->newList($owner);
        $connection = $this->em()->getConnection();

        $cases = [
            '{"a": 1}' => null,
            '"dairy"' => null,
            '123' => null,
            '[]' => null,
            '[1, null, ["x"]]' => null,
            '["dairy", "dairy", "zzz", "Meat", "meat"]' => ['dairy', 'meat'],
        ];
        foreach ($cases as $stored => $expected) {
            $stored = (string) $stored;
            $connection->executeStatement('UPDATE shopping_list SET category_order = ? WHERE id = ?', [$stored, $list['id']]);
            $response = $this->api('GET', self::LISTS . '/' . $list['id'], $token);
            self::assertSame(200, $response->getStatusCode(), $stored);
            self::assertSame($expected, $this->json($response)['categoryOrder'], $stored);
        }
    }

    // ── T14 (SR-10): who may change the order ─────────────────────────────────

    public function testViewOnlyUserCannotChangeOrderOrCategoryOnOwnOrSharedLists(): void
    {
        $owner = 'owner-perm';
        $reader = 'reader-perm';
        $own = $this->newList($owner, ['categoryOrder' => ['meat']]);
        $viewToken = $this->token($owner, ['dashboard.view', 'shopping.view']);

        foreach (['PATCH', 'PUT'] as $method) {
            self::assertSame(403, $this->api($method, self::LISTS . '/' . $own['id'], $viewToken, ['categoryOrder' => ['dairy']])->getStatusCode(), $method . ' own list');
        }
        self::assertSame(403, $this->api('PATCH', self::LISTS . '/' . $own['id'] . '/products/' . $own['products'][0]['id'], $viewToken, ['category' => 'meat'])->getStatusCode());
        self::assertSame(403, $this->api('POST', self::LISTS, $viewToken, ['name' => 'x', 'categoryOrder' => ['dairy']])->getStatusCode());

        $this->shareListDirectly((int) $own['id'], [$reader]);
        $readerToken = $this->token($reader, ['dashboard.view', 'shopping.view']);
        self::assertSame(403, $this->api('PATCH', self::LISTS . '/' . $own['id'], $readerToken, ['categoryOrder' => ['dairy']])->getStatusCode(), 'shared list, view only');
        self::assertSame(200, $this->api('GET', self::LISTS . '/' . $own['id'], $readerToken)->getStatusCode(), 'reading is allowed');

        self::assertSame('["meat"]', $this->dbOrder((int) $own['id']));
    }

    public function testUserWithoutAccessToTheListCannotChangeIt(): void
    {
        $list = $this->newList('owner-private', ['categoryOrder' => ['meat']]);

        $response = $this->api('PATCH', self::LISTS . '/' . $list['id'], $this->token('stranger'), ['categoryOrder' => ['dairy']]);

        self::assertSame(403, $response->getStatusCode());
        self::assertSame('["meat"]', $this->dbOrder((int) $list['id']));
    }

    public function testListOfAnotherInstanceIsNotReachableAndNothingIsWritten(): void
    {
        $list = $this->newList('owner-inst', ['categoryOrder' => ['meat']]);
        $otherInstance = $this->token('owner-inst', null, [self::INSTANCE_A, self::INSTANCE_B], self::INSTANCE_B);

        $response = $this->api('PATCH', self::LISTS . '/' . $list['id'], $otherInstance, ['categoryOrder' => ['dairy']], self::INSTANCE_B);

        self::assertSame(404, $response->getStatusCode());
        self::assertSame('["meat"]', $this->dbOrder((int) $list['id']));
    }

    public function testCollaboratorWithManageChangesTheSharedOrderForEveryone(): void
    {
        $list = $this->newList('owner-collab');
        $this->shareListDirectly((int) $list['id'], ['mate-collab']);

        $changed = $this->api('PATCH', self::LISTS . '/' . $list['id'], $this->token('mate-collab'), ['categoryOrder' => ['snacks', 'dairy']]);
        self::assertSame(200, $changed->getStatusCode(), (string) $changed->getContent());

        self::assertSame(['snacks', 'dairy'], $this->json($this->api('GET', self::LISTS . '/' . $list['id'], $this->token('owner-collab')))['categoryOrder']);
        self::assertSame(['snacks', 'dairy'], $this->json($this->api('GET', self::LISTS . '/' . $list['id'], $this->token('mate-collab', ['dashboard.view', 'shopping.view'])))['categoryOrder']);
    }

    public function testTickingOffCannotSmuggleCategoriesOrOrder(): void
    {
        $list = $this->newList('owner-bought', ['categoryOrder' => ['meat']]);
        $viewToken = $this->token('owner-bought', ['dashboard.view', 'shopping.view']);
        $productId = $list['products'][0]['id'];

        $response = $this->api('PATCH', self::LISTS . '/' . $list['id'] . '/products/' . $productId . '/bought', $viewToken, [
            'bought' => true,
            'category' => 'meat',
            'categoryOrder' => ['dairy'],
            'name' => 'Hacked',
        ]);

        self::assertSame(200, $response->getStatusCode(), (string) $response->getContent());
        $product = $this->json($response);
        self::assertTrue($product['bought']);
        self::assertSame('dairy', $product['category']);
        self::assertSame('Milk', $product['name']);
        self::assertSame('["meat"]', $this->dbOrder((int) $list['id']));
    }

    // ── T15 (SR-11, SR-12): limits and the cost of writes ─────────────────────

    public function testProductCountIsLimitedTo200(): void
    {
        $token = $this->token('owner-limit');
        $products = static fn(int $n): array => array_map(static fn(int $i): array => ['name' => 'p' . $i], range(1, $n));

        $tooMany = $this->api('POST', self::LISTS, $token, ['name' => 'Big', 'products' => $products(201)]);
        $this->assertProblem422($tooMany, 'products', 'create 201');

        $started = microtime(true);
        $max = $this->api('POST', self::LISTS, $token, ['name' => 'Big', 'products' => $products(200)]);
        self::assertSame(201, $max->getStatusCode(), substr((string) $max->getContent(), 0, 300));
        self::assertCount(200, $this->json($max)['products']);
        self::assertLessThan(10.0, microtime(true) - $started);

        $id = $this->json($max)['id'];
        foreach (['PUT', 'PATCH'] as $method) {
            $this->assertProblem422($this->api($method, self::LISTS . '/' . $id, $token, ['products' => $products(201)]), 'products', $method . ' 201');
            self::assertSame(200, $this->api($method, self::LISTS . '/' . $id, $token, ['products' => $products(200)])->getStatusCode(), $method . ' 200');
        }
    }

    /** `products` sent as a JSON object (string keys) must not crash the position handling. */
    public function testProductsSentAsObjectAreAcceptedAsAList(): void
    {
        $token = $this->token('owner-object');
        $created = $this->api('POST', self::LISTS, $token, ['name' => 'Obj', 'products' => ['x' => ['name' => 'a'], 'y' => ['name' => 'b']]]);
        self::assertSame(201, $created->getStatusCode(), substr((string) $created->getContent(), 0, 300));
        self::assertSame([0, 1], array_column($this->json($created)['products'], 'position'));

        $put = $this->api('PUT', self::LISTS . '/' . $this->json($created)['id'], $token, ['products' => ['k' => ['name' => 'c']]]);
        self::assertSame(200, $put->getStatusCode(), substr((string) $put->getContent(), 0, 300));
        self::assertSame(['c'], array_column($this->json($put)['products'], 'name'));
    }

    public function testProductFieldLimits(): void
    {
        $token = $this->token('owner-fields');
        $post = fn(array $product): Response => $this->api('POST', self::LISTS, $token, ['name' => 'L', 'products' => [$product]]);

        $this->assertProblem422($post(['name' => 'a', 'qty' => 10000]), 'qty', 'qty 10000');
        $this->assertProblem422($post(['name' => 'a', 'qty' => 0]), 'qty', 'qty 0');
        self::assertSame(201, $post(['name' => 'a', 'qty' => 9999])->getStatusCode());
        $this->assertProblem422($post(['name' => "mil\u{0000}k"]), 'name', 'NUL in name');
        $this->assertProblem422($post(['name' => "mil\nk"]), 'name', 'newline in name');
        $this->assertProblem422($post(['name' => '    ']), 'name', 'blank name');
        $this->assertProblem422($post(['name' => str_repeat('a', 256)]), 'name', '256 characters');
        self::assertSame(201, $post(['name' => str_repeat('ą', 255)])->getStatusCode());
        self::assertSame('Milk', $this->json($post(['name' => '  Milk  ']))['products'][0]['name'], 'names are trimmed');
    }

    public function testWritesRunNoSuggestionLogicAndTheirQueryCountDoesNotGrowWithProducts(): void
    {
        // Structural: the write service cannot call the suggester, the classifier or the history query.
        $constructor = (new \ReflectionClass(ShoppingListService::class))->getConstructor();
        self::assertNotNull($constructor);
        foreach ($constructor->getParameters() as $parameter) {
            $type = (string) $parameter->getType();
            self::assertStringNotContainsString('Suggester', $type);
            self::assertStringNotContainsString('Classifier', $type);
        }
        self::assertStringNotContainsString(ShoppingCategorySuggester::class, (string) file_get_contents((new \ReflectionClass(ShoppingListService::class))->getFileName() ?: ''));

        // Behavioural: SELECTs per request are constant, INSERTs follow the products.
        $this->client->disableReboot();
        $token = $this->token('owner-count');
        $products = static fn(int $n): array => array_map(static fn(int $i): array => ['name' => 'p' . $i, 'category' => 'dairy'], range(1, $n));
        $this->api('POST', self::LISTS, $token, ['name' => 'warm-up', 'products' => $products(1)]);

        $small = $this->measure(fn() => $this->api('POST', self::LISTS, $token, ['name' => 'S', 'products' => $products(2)]));
        $large = $this->measure(fn() => $this->api('POST', self::LISTS, $token, ['name' => 'L', 'products' => $products(200)]));
        self::assertSame($small['select'], $large['select'], 'SELECTs of POST do not depend on the number of products');
        self::assertGreaterThanOrEqual(200, $large['insert']);

        $id = $this->json($this->api('POST', self::LISTS, $token, ['name' => 'U', 'products' => $products(1)]))['id'];
        $smallPut = $this->measure(fn() => $this->api('PUT', self::LISTS . '/' . $id, $token, ['products' => $products(2)]));
        $largePut = $this->measure(fn() => $this->api('PUT', self::LISTS . '/' . $id, $token, ['products' => $products(200)]));
        self::assertSame($smallPut['select'], $largePut['select'], 'SELECTs of PUT do not depend on the number of products');
    }

    /** @return array{select: int, insert: int} */
    private function measure(callable $request): array
    {
        $connection = $this->em()->getConnection();
        $counter = static fn(string $name): int => (int) $connection->fetchAssociative('SHOW SESSION STATUS LIKE ' . $connection->quote($name))['Value'];

        $before = ['select' => $counter('Com_select'), 'insert' => $counter('Com_insert')];
        $response = $request();
        self::assertLessThan(300, $response->getStatusCode(), (string) $response->getContent());

        return ['select' => $counter('Com_select') - $before['select'], 'insert' => $counter('Com_insert') - $before['insert']];
    }
}
