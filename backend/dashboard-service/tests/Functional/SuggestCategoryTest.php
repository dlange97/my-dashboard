<?php

declare(strict_types=1);

namespace App\Tests\Functional;

use App\Shopping\ShoppingCategory;
use Symfony\Component\HttpFoundation\Response;

/**
 * Category suggestions: route, permissions, input validation, response shape, history scope
 * (SR-1..SR-4, SR-6; threat-model tests T1-T8, T10).
 */
final class SuggestCategoryTest extends DashboardWebTestCase
{
    private const URI = '/dashboard/shopping-lists/suggest-category';

    /** A fresh user id per test: the per-user rate-limit bucket outlives the database cleanup. */
    private function uid(string $prefix = 'user'): string
    {
        return $prefix . '-' . bin2hex(random_bytes(6));
    }

    /**
     * @param list<string>|null $permissions
     * @return array<string, mixed>
     */
    private function suggest(string $name, string $userId, ?string $instance = self::INSTANCE_A, ?array $permissions = null): array
    {
        $response = $this->api('POST', self::URI, $this->token($userId, $permissions, [self::INSTANCE_A, self::INSTANCE_B], $instance), ['name' => $name], $instance);
        self::assertSame(200, $response->getStatusCode(), (string) $response->getContent());

        return $this->json($response);
    }

    /** @param list<array{name: string, category: string|null}> $products */
    private function listWith(string $owner, array $products, string $instance = self::INSTANCE_A): int
    {
        $response = $this->api(
            'POST',
            '/dashboard/shopping-lists',
            $this->token($owner, null, [self::INSTANCE_A, self::INSTANCE_B], $instance),
            ['name' => 'History', 'products' => $products],
            $instance,
        );
        self::assertSame(201, $response->getStatusCode(), (string) $response->getContent());

        return (int) $this->json($response)['id'];
    }

    // ── T6/T8 (SR-2, SR-4): route, shape, headers ─────────────────────────────

    public function testReturnsExactlyTheDocumentedShapeWithNoStore(): void
    {
        $response = $this->api('POST', self::URI, $this->token($this->uid()), ['name' => 'mleko']);

        self::assertSame(200, $response->getStatusCode(), (string) $response->getContent());
        self::assertSame(['category' => 'dairy', 'source' => 'dictionary', 'confidence' => 'high'], $this->json($response));
        self::assertSame(['category', 'source', 'confidence'], array_keys($this->json($response)));
        self::assertStringContainsString('no-store', (string) $response->headers->get('Cache-Control'));
        self::assertStringContainsString('private', (string) $response->headers->get('Cache-Control'));
        self::assertFalse($response->headers->has('ETag'));
        self::assertFalse($response->headers->has('Last-Modified'));
        self::assertStringContainsString('X-Instance-Id', (string) $response->headers->get('Vary'));
        self::assertStringStartsWith('application/json', (string) $response->headers->get('Content-Type'));
    }

    public function testNoMatchIsStill200WithNulls(): void
    {
        $body = $this->suggest('xyzzy qwerty', $this->uid());

        self::assertSame(['category' => null, 'source' => 'none', 'confidence' => 'low'], $body);
    }

    public function testEveryValueIsFromTheDeclaredSets(): void
    {
        $user = $this->uid();
        foreach (['mleko', 'sok jabłkowy', 'unknown thing', 'jogurt truskawkowy', 'kefir'] as $name) {
            $body = $this->suggest($name, $user);
            self::assertContains($body['category'], [...ShoppingCategory::values(), null]);
            self::assertContains($body['source'], ['history', 'dictionary', 'none']);
            self::assertContains($body['confidence'], ['high', 'low']);
            self::assertCount(3, $body);
        }
    }

    public function testRouteIsNotShadowedByTheListRoutes(): void
    {
        $token = $this->token($this->uid());

        // Other methods on the same path never answer with a suggestion and never fail with a 5xx.
        foreach (['GET', 'PUT', 'PATCH', 'DELETE'] as $method) {
            $response = $this->api($method, self::URI, $token, $method === 'GET' ? null : ['name' => 'mleko']);
            self::assertContains($response->getStatusCode(), [404, 405], $method);
            self::assertArrayNotHasKey('source', json_decode((string) $response->getContent(), true) ?? []);
        }
    }

    public function testAnonymousIs401(): void
    {
        $this->client->request('POST', self::URI, server: ['CONTENT_TYPE' => 'application/json', 'HTTP_X_INSTANCE_ID' => self::INSTANCE_A], content: '{"name":"mleko"}');

        self::assertSame(401, $this->client->getResponse()->getStatusCode());
        self::assertSame('application/problem+json', $this->client->getResponse()->headers->get('Content-Type'));
    }

    public function testViewOnlyAndPermissionlessUsersAreForbidden(): void
    {
        $viewOnly = $this->token($this->uid(), ['dashboard.view', 'shopping.view']);
        self::assertSame(403, $this->api('POST', self::URI, $viewOnly, ['name' => 'mleko'])->getStatusCode());

        $none = $this->token($this->uid(), ['dashboard.view']);
        $response = $this->api('POST', self::URI, $none, ['name' => 'mleko']);
        self::assertSame(403, $response->getStatusCode());
        self::assertSame('application/problem+json', $response->headers->get('Content-Type'));
    }

    public function testForeignInstanceIsRejected(): void
    {
        $token = $this->token($this->uid(), null, [self::INSTANCE_A]);
        $response = $this->api('POST', self::URI, $token, ['name' => 'mleko'], self::INSTANCE_B);

        self::assertSame(403, $response->getStatusCode());
        self::assertSame('instance_access_denied', $this->json($response)['code']);
    }

    // ── T7 (SR-3): input ──────────────────────────────────────────────────────

    /** @return iterable<string, array{mixed}> */
    public static function invalidNames(): iterable
    {
        yield 'missing' => [null];
        yield 'empty' => [''];
        yield 'spaces only' => ['    '];
        yield '101 characters' => [str_repeat('a', 101)];
        yield '101 multibyte characters' => [str_repeat('ą', 101)];
        yield 'NUL inside' => ["mle\u{0000}ko"];
        yield 'newline inside' => ["mleko\nser"];
        yield 'array' => [['mleko']];
        yield 'object' => [['a' => 'mleko']];
        yield 'number' => [123];
        yield 'bool' => [true];
        yield 'null' => [false];
    }

    public function testInvalidNamesAre422ProblemJsonAndNeverA5xx(): void
    {
        $token = $this->token($this->uid());

        foreach (self::invalidNames() as $label => [$value]) {
            $body = $value === null ? [] : ['name' => $value];
            $response = $this->api('POST', self::URI, $token, $body);

            self::assertSame(422, $response->getStatusCode(), $label . ': ' . $response->getContent());
            self::assertSame('application/problem+json', $response->headers->get('Content-Type'), $label);
            self::assertSame('name', $this->json($response)['violations'][0]['propertyPath'] ?? null, $label);
        }
    }

    public function testBoundaryNamesAreAccepted(): void
    {
        $user = $this->uid();

        self::assertSame('dairy', $this->suggest('  mleko  ', $user)['category'], 'trimmed');
        self::assertSame(['category' => null, 'source' => 'none', 'confidence' => 'low'], $this->suggest(str_repeat('ą', 100), $user), '100 multibyte characters = 200 bytes');
        self::assertSame(['category' => null, 'source' => 'none', 'confidence' => 'low'], $this->suggest(str_repeat('a', 100), $user));
        self::assertSame('none', $this->suggest('a', $user)['source']);
        self::assertSame('none', $this->suggest("\u{202E}\u{200B}\u{FEFF}x", $user)['source'], 'invisible format characters are not control characters');
    }

    public function testInvalidUtf8BodyIs400NotA500(): void
    {
        $token = $this->token($this->uid());
        $this->client->request('POST', self::URI, server: [
            'HTTP_AUTHORIZATION' => 'Bearer ' . $token,
            'HTTP_X_INSTANCE_ID' => self::INSTANCE_A,
            'CONTENT_TYPE' => 'application/json',
        ], content: "{\"name\":\"mle\xFFko\"}");

        self::assertSame(400, $this->client->getResponse()->getStatusCode());
        self::assertSame('application/problem+json', $this->client->getResponse()->headers->get('Content-Type'));
    }

    public function testNonJsonBodyIsRejected(): void
    {
        $token = $this->token($this->uid());
        $this->client->request('POST', self::URI, server: [
            'HTTP_AUTHORIZATION' => 'Bearer ' . $token,
            'HTTP_X_INSTANCE_ID' => self::INSTANCE_A,
            'CONTENT_TYPE' => 'application/x-www-form-urlencoded',
        ], content: 'name=mleko');

        self::assertContains($this->client->getResponse()->getStatusCode(), [400, 415, 422]);
        self::assertLessThan(500, $this->client->getResponse()->getStatusCode());
    }

    // ── History (SR-1): who sees whose data ───────────────────────────────────

    public function testOwnHistoryBeatsTheDictionary(): void
    {
        $owner = $this->uid();
        $this->listWith($owner, [['name' => 'mleko', 'category' => 'household']]);

        self::assertSame(
            ['category' => 'household', 'source' => 'history', 'confidence' => 'low'],
            $this->suggest('mleko', $owner),
            'a single past use is a low-confidence history hit',
        );

        $this->listWith($owner, [['name' => 'Mleko 2% 1l', 'category' => 'household']]);
        self::assertSame(
            ['category' => 'household', 'source' => 'history', 'confidence' => 'high'],
            $this->suggest('mleka', $owner),
            'two uses of the same normalized name: high confidence, whatever the form',
        );
    }

    public function testMostFrequentHistoryCategoryWins(): void
    {
        $owner = $this->uid();
        $this->listWith($owner, [
            ['name' => 'kefir', 'category' => 'snacks'],
            ['name' => 'kefir', 'category' => 'dairy'],
            ['name' => 'kefir', 'category' => 'dairy'],
        ]);

        $result = $this->suggest('kefir', $owner);
        self::assertSame('dairy', $result['category']);
        self::assertSame('history', $result['source']);
        self::assertSame('high', $result['confidence'], '2 of 3 (66%) reaches the 60% share');

        $split = $this->uid();
        $this->listWith($split, [['name' => 'kefir', 'category' => 'snacks'], ['name' => 'kefir', 'category' => 'dairy']]);
        $tie = $this->suggest('kefir', $split);
        self::assertSame('low', $tie['confidence'], '50% is not confident');
        self::assertSame('history', $tie['source']);
    }

    public function testAnotherUserOfTheSameInstanceNeverSeesMyHistory(): void
    {
        $alice = $this->uid('alice');
        $bob = $this->uid('bob');
        $this->listWith($alice, [['name' => 'kefir', 'category' => 'snacks'], ['name' => 'kefir', 'category' => 'snacks']]);

        $before = $this->suggest('kefir', $bob);
        self::assertSame('dictionary', $before['source']);
        self::assertSame('dairy', $before['category']);

        // T5: Alice's later writes do not change Bob's answer for the same name.
        $this->listWith($alice, [['name' => 'kefir', 'category' => 'snacks']]);
        self::assertSame($before, $this->suggest('kefir', $bob));

        self::assertSame('history', $this->suggest('kefir', $alice)['source']);
    }

    public function testListsSharedWithMeDoNotFeedMyHistory(): void
    {
        $alice = $this->uid('alice');
        $bob = $this->uid('bob');
        $listId = $this->listWith($alice, [['name' => 'kefir', 'category' => 'snacks']]);
        $this->shareListDirectly($listId, [$bob]);

        // Bob can open the list, but his suggestions come from lists he owns only.
        self::assertSame(200, $this->api('GET', '/dashboard/shopping-lists/' . $listId, $this->token($bob))->getStatusCode());
        self::assertSame('dictionary', $this->suggest('kefir', $bob)['source']);
        self::assertSame('history', $this->suggest('kefir', $alice)['source'], 'the owner keeps using the shared list');
    }

    public function testHistoryIsPerInstance(): void
    {
        $user = $this->uid();
        $this->listWith($user, [['name' => 'kefir', 'category' => 'snacks']], self::INSTANCE_A);

        self::assertSame('history', $this->suggest('kefir', $user, self::INSTANCE_A)['source']);
        self::assertSame('dictionary', $this->suggest('kefir', $user, self::INSTANCE_B)['source'], 'same person, other instance');
    }

    public function testRowsWithoutInstanceNeverEnterTheHistory(): void
    {
        $user = $this->uid();
        $listId = $this->listWith($user, [['name' => 'kefir', 'category' => 'snacks']]);
        self::assertSame('history', $this->suggest('kefir', $user)['source']);

        // Legacy product row without instance: ignored.
        $this->em()->getConnection()->executeStatement('UPDATE shopping_list_product SET instance_id = NULL WHERE shopping_list_id = ?', [$listId]);
        self::assertSame('dictionary', $this->suggest('kefir', $user)['source'], 'product with instance_id NULL');

        // Legacy list row without instance: ignored.
        $this->em()->getConnection()->executeStatement('UPDATE shopping_list_product SET instance_id = ? WHERE shopping_list_id = ?', [self::INSTANCE_A, $listId]);
        self::assertSame('history', $this->suggest('kefir', $user)['source']);
        $this->em()->getConnection()->executeStatement('UPDATE shopping_list SET instance_id = NULL WHERE id = ?', [$listId]);
        self::assertSame('dictionary', $this->suggest('kefir', $user)['source'], 'list with instance_id NULL');
    }

    public function testListsInTheTrashLeaveTheHistoryAndComeBackOnRestore(): void
    {
        $user = $this->uid();
        $listId = $this->listWith($user, [['name' => 'kefir', 'category' => 'snacks']]);
        $token = $this->token($user);

        self::assertSame(204, $this->api('DELETE', '/dashboard/shopping-lists/' . $listId, $token)->getStatusCode());
        self::assertSame('dictionary', $this->suggest('kefir', $user)['source']);

        self::assertSame(200, $this->api('POST', '/dashboard/shopping-lists/' . $listId . '/restore', $token)->getStatusCode());
        self::assertSame('history', $this->suggest('kefir', $user)['source']);
    }

    public function testLegacyFreeTextCategoriesAreIgnoredByTheHistory(): void
    {
        $user = $this->uid();
        $listId = $this->listWith($user, [['name' => 'kefir', 'category' => null]]);
        $this->em()->getConnection()->executeStatement("UPDATE shopping_list_product SET category = 'Nabiał' WHERE shopping_list_id = ?", [$listId]);

        self::assertSame('dictionary', $this->suggest('kefir', $user)['source']);
    }

    public function testHistoryIsReadFromTheMostRecentRowsOnly(): void
    {
        $user = $this->uid();
        $listId = $this->listWith($user, [['name' => 'kefir', 'category' => 'snacks']]);
        $connection = $this->em()->getConnection();

        // 500 newer rows of something else push the old "kefir" out of the window.
        $row = $connection->fetchAssociative('SELECT * FROM shopping_list_product WHERE shopping_list_id = ?', [$listId]);
        self::assertIsArray($row);
        $values = [];
        for ($i = 0; $i < 500; ++$i) {
            $values[] = sprintf('(%d, %s, 1, 0, %s, 0, NOW(), NOW(), %s, %d, %d)', $listId, $connection->quote('chleb ' . $i), $connection->quote('bakery'), $connection->quote((string) $row['instance_id']), 1, 1);
        }
        $connection->executeStatement('INSERT INTO shopping_list_product (shopping_list_id, name, qty, position, category, bought, created_at, updated_at, instance_id, created_by, updated_by) VALUES ' . implode(',', $values));

        self::assertSame('dictionary', $this->suggest('kefir', $user)['source'], 'outside the newest 500 rows');
    }

    // ── T10 (SR-6): rate limit ────────────────────────────────────────────────

    public function testRateLimitIs60PerMinutePerUserAndDoesNotTouchOtherRoutes(): void
    {
        $user = $this->uid('limited');
        $token = $this->token($user);

        for ($i = 1; $i <= 60; ++$i) {
            self::assertSame(200, $this->api('POST', self::URI, $token, ['name' => 'mleko'])->getStatusCode(), 'request ' . $i);
        }

        $blocked = $this->api('POST', self::URI, $token, ['name' => 'mleko']);
        self::assertSame(Response::HTTP_TOO_MANY_REQUESTS, $blocked->getStatusCode());
        self::assertSame('application/problem+json', $blocked->headers->get('Content-Type'));
        self::assertSame('rate_limited', $this->json($blocked)['code']);
        self::assertGreaterThanOrEqual(0, (int) $blocked->headers->get('Retry-After'));
        self::assertNotNull($blocked->headers->get('Retry-After'));

        // Other routes of the same user are unaffected (own bucket) ...
        self::assertSame(200, $this->api('GET', '/dashboard/shopping-lists', $token)->getStatusCode());
        // ... and so is another user behind the same IP address.
        self::assertSame(200, $this->api('POST', self::URI, $this->token($this->uid('other')), ['name' => 'mleko'])->getStatusCode());
    }

    public function testBlockedRequestsAreLoggedWithoutTheProductName(): void
    {
        $user = $this->uid('logged');
        $token = $this->token($user);
        for ($i = 0; $i < 60; ++$i) {
            $this->api('POST', self::URI, $token, ['name' => 'mleko']);
        }
        $sentinel = 'SENTINEL-' . bin2hex(random_bytes(8));
        self::assertSame(429, $this->api('POST', self::URI, $token, ['name' => $sentinel])->getStatusCode());

        $rows = $this->em()->getConnection()->fetchAllAssociative('SELECT * FROM rate_limit_log ORDER BY id DESC LIMIT 5');
        self::assertNotSame([], $rows);
        self::assertStringNotContainsString($sentinel, json_encode($rows, JSON_THROW_ON_ERROR));
        self::assertSame(self::URI, $rows[0]['path']);
    }
}
