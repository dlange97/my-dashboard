<?php

declare(strict_types=1);

namespace App\Tests\Functional;

/**
 * K7: notes.view / notes.manage / wish.view in access_control.
 */
final class PermissionAccessTest extends DashboardWebTestCase
{
    public function testNotesViewAllowsReadOnly(): void
    {
        $reader = $this->token('reader', ['dashboard.view', 'notes.view']);

        self::assertSame(200, $this->api('GET', '/dashboard/notes', $reader)->getStatusCode());
        self::assertSame(403, $this->api('POST', '/dashboard/notes', $reader, ['title' => 'x'])->getStatusCode());
    }

    public function testNotesRequireNotesView(): void
    {
        $token = $this->token('nobody', ['dashboard.view']);

        self::assertSame(403, $this->api('GET', '/dashboard/notes', $token)->getStatusCode());
    }

    public function testNotesManageCrud(): void
    {
        $token = $this->token('writer');

        $created = $this->api('POST', '/dashboard/notes', $token, ['title' => 'Plan', 'content' => '<p>a</p>']);
        self::assertSame(201, $created->getStatusCode(), (string) $created->getContent());
        $id = $this->json($created)['id'];

        $updated = $this->api('PATCH', '/dashboard/notes/' . $id, $token, ['title' => 'Plan B', 'color' => '#dbeafe']);
        self::assertSame(200, $updated->getStatusCode());
        self::assertSame('Plan B', $this->json($updated)['title']);

        self::assertCount(1, $this->json($this->api('GET', '/dashboard/notes', $token)));
        self::assertSame(204, $this->api('DELETE', '/dashboard/notes/' . $id, $token)->getStatusCode());
        self::assertCount(0, $this->json($this->api('GET', '/dashboard/notes', $token)));
    }

    public function testWishSearchRequiresWishView(): void
    {
        $without = $this->token('u', ['dashboard.view']);
        self::assertSame(403, $this->api('GET', '/dashboard/wish-search/topics', $without)->getStatusCode());
        self::assertSame(403, $this->api('POST', '/dashboard/wish-search', $without, ['topic' => 'x'])->getStatusCode());

        $with = $this->token('u', ['dashboard.view', 'wish.view']);
        self::assertSame(200, $this->api('GET', '/dashboard/wish-search/topics', $with)->getStatusCode());
        $missing = $this->api('POST', '/dashboard/wish-search', $with, []);
        self::assertSame(422, $missing->getStatusCode());
        self::assertSame('topic', $this->json($missing)['violations'][0]['propertyPath']);
        self::assertSame(422, $this->api('POST', '/dashboard/wish-search', $with, ['topic' => 'does-not-exist'])->getStatusCode());
    }

    public function testTodosCrud(): void
    {
        $token = $this->token('writer');

        $created = $this->api('POST', '/dashboard/todos', $token, ['text' => 'Buy milk', 'dueDate' => '2026-12-31']);
        self::assertSame(201, $created->getStatusCode(), (string) $created->getContent());
        $id = $this->json($created)['id'];

        self::assertTrue($this->json($this->api('PATCH', '/dashboard/todos/' . $id . '/toggle', $token))['done']);
        self::assertSame('Buy oat milk', $this->json($this->api('PATCH', '/dashboard/todos/' . $id, $token, ['text' => 'Buy oat milk']))['text']);
        self::assertCount(1, $this->json($this->api('GET', '/dashboard/todos', $token)));
        self::assertSame(403, $this->api('GET', '/dashboard/todos', $this->token('x', ['dashboard.view']))->getStatusCode());
        self::assertSame(204, $this->api('DELETE', '/dashboard/todos/' . $id, $token)->getStatusCode());
    }

    /** Category suggestions: POST but read-only; needs shopping.manage, and the route is not shadowed by /{id}. */
    public function testCategorySuggestionRequiresShoppingManage(): void
    {
        $uri = '/dashboard/shopping-lists/suggest-category';

        self::assertSame(403, $this->api('POST', $uri, $this->token('perm-view', ['dashboard.view', 'shopping.view']), ['name' => 'mleko'])->getStatusCode());
        self::assertSame(403, $this->api('POST', $uri, $this->token('perm-none', ['dashboard.view']), ['name' => 'mleko'])->getStatusCode());

        $ok = $this->api('POST', $uri, $this->token('perm-manage', ['dashboard.view', 'shopping.view', 'shopping.manage']), ['name' => 'mleko']);
        self::assertSame(200, $ok->getStatusCode(), (string) $ok->getContent());
        self::assertSame('dairy', $this->json($ok)['category']);
    }

    public function testShoppingListCrud(): void
    {
        $token = $this->token('user-a');
        $list  = $this->createList();

        self::assertSame(200, $this->api('GET', '/dashboard/shopping-lists/' . $list['id'], $token)->getStatusCode());
        $renamed = $this->api('PUT', '/dashboard/shopping-lists/' . $list['id'], $token, ['name' => 'Weekend']);
        self::assertSame('Weekend', $this->json($renamed)['name']);
        $status = $this->api('PATCH', '/dashboard/shopping-lists/' . $list['id'] . '/status', $token, ['status' => 'archived']);
        self::assertSame(200, $status->getStatusCode(), (string) $status->getContent());
        $product = $this->api('POST', '/dashboard/shopping-lists/' . $list['id'] . '/products', $token, ['name' => 'Eggs']);
        self::assertSame(201, $product->getStatusCode());
        self::assertSame(204, $this->api('DELETE', sprintf('/dashboard/shopping-lists/%d/products/%d', $list['id'], $this->json($product)['id']), $token)->getStatusCode());
        self::assertSame(422, $this->api('PATCH', '/dashboard/shopping-lists/' . $list['id'] . '/status', $token, [])->getStatusCode());
        self::assertSame(422, $this->api('PATCH', '/dashboard/shopping-lists/' . $list['id'] . '/status', $token, ['status' => 'bogus'])->getStatusCode());
        self::assertSame(422, $this->api('POST', '/dashboard/shopping-lists/' . $list['id'] . '/products', $token, ['name' => ''])->getStatusCode());
        self::assertSame(204, $this->api('DELETE', '/dashboard/shopping-lists/' . $list['id'], $token)->getStatusCode());
    }
}
