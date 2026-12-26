<?php

declare(strict_types=1);

namespace App\Tests\Functional;

use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Component\Console\Tester\CommandTester;

/**
 * Contract K6: DELETE moves notes, todos and shopping lists to a 30-day trash,
 * `GET …?trash=1` lists the owner's trash (K3 envelope), `POST …/{id}/restore` restores it.
 */
final class TrashTest extends DashboardWebTestCase
{
    /** @return iterable<string, array{string, array<string, mixed>, string}> */
    public static function resources(): iterable
    {
        yield 'note' => ['/dashboard/notes', ['title' => 'Trash me'], 'notes.view'];
        yield 'todo' => ['/dashboard/todos', ['text' => 'Trash me'], 'todos.view'];
        yield 'list' => ['/dashboard/shopping-lists', ['name' => 'Trash me', 'products' => [['name' => 'Milk']]], 'shopping.view'];
    }

    /** @param array<string, mixed> $payload */
    #[\PHPUnit\Framework\Attributes\DataProvider('resources')]
    public function testDeleteTrashRestore(string $base, array $payload, string $viewPermission): void
    {
        $owner = $this->token('owner');
        $guest = $this->token('guest');

        $created = $this->api('POST', $base, $owner, $payload);
        self::assertSame(201, $created->getStatusCode(), (string) $created->getContent());
        $id = (int) $this->json($created)['id'];
        $this->api('POST', $base . '/' . $id . '/share', $owner, ['userId' => 'guest']);

        self::assertSame(403, $this->api('DELETE', $base . '/' . $id, $guest)->getStatusCode(), 'only the owner deletes');
        self::assertSame(204, $this->api('DELETE', $base . '/' . $id, $owner)->getStatusCode());

        self::assertCount(0, $this->json($this->api('GET', $base, $owner)), 'trashed item leaves the list');
        self::assertCount(0, $this->json($this->api('GET', $base, $guest)), 'and disappears for users it was shared with');
        self::assertSame(404, $this->api('PATCH', $base . '/' . $id, $owner, [])->getStatusCode());
        self::assertSame(404, $this->api('DELETE', $base . '/' . $id, $owner)->getStatusCode());

        $trash = $this->json($this->api('GET', $base . '?trash=1', $owner));
        self::assertSame(['page' => 1, 'perPage' => 50, 'total' => 1, 'totalPages' => 1], $trash['pagination']);
        self::assertSame($id, $trash['items'][0]['id']);
        self::assertNotNull($trash['items'][0]['deletedAt']);
        self::assertSame(0, $this->json($this->api('GET', $base . '?trash=1', $guest))['pagination']['total'], 'trash is owner-only');

        self::assertSame(404, $this->api('POST', $base . '/' . $id . '/restore', $guest)->getStatusCode());
        $viewer = $this->token('owner', [$viewPermission]);
        self::assertSame(403, $this->api('POST', $base . '/' . $id . '/restore', $viewer)->getStatusCode(), '*.manage required');
        self::assertSame(404, $this->api('POST', $base . '/999999/restore', $owner)->getStatusCode());

        $restored = $this->api('POST', $base . '/' . $id . '/restore', $owner);
        self::assertSame(200, $restored->getStatusCode(), (string) $restored->getContent());
        self::assertSame($id, $this->json($restored)['id']);
        self::assertNull($this->json($restored)['deletedAt']);
        self::assertCount(1, $this->json($this->api('GET', $base, $guest)), 'restored item is shared again');
        self::assertSame(404, $this->api('POST', $base . '/' . $id . '/restore', $owner)->getStatusCode(), 'no longer in trash');
    }

    public function testTrashedListHidesItsProducts(): void
    {
        $owner = $this->token('owner');
        $list  = $this->createList('owner');
        $productId = $list['products'][0]['id'];

        $this->api('DELETE', '/dashboard/shopping-lists/' . $list['id'], $owner);

        self::assertSame(404, $this->api('GET', '/dashboard/shopping-lists/' . $list['id'], $owner)->getStatusCode());
        self::assertSame(404, $this->api('PATCH', '/dashboard/shopping-lists/' . $list['id'] . '/products/' . $productId . '/bought', $owner, ['bought' => true])->getStatusCode());
        self::assertSame(404, $this->api('DELETE', '/dashboard/shopping-lists/' . $list['id'] . '/products/' . $productId, $owner)->getStatusCode());
    }

    public function testTrashIsInstanceScoped(): void
    {
        $owner = $this->token('owner');
        $id = $this->json($this->api('POST', '/dashboard/notes', $owner, ['title' => 'A']))['id'];
        $this->api('DELETE', '/dashboard/notes/' . $id, $owner);

        $multi = $this->token('owner', instances: [self::INSTANCE_A, self::INSTANCE_B]);
        self::assertSame(0, $this->json($this->api('GET', '/dashboard/notes?trash=1', $multi, instanceId: self::INSTANCE_B))['pagination']['total']);
        self::assertSame(404, $this->api('POST', '/dashboard/notes/' . $id . '/restore', $multi, instanceId: self::INSTANCE_B)->getStatusCode());
    }

    public function testPurgeTrashRemovesItemsOlderThanCutoffWithProducts(): void
    {
        $owner = $this->token('owner');
        $list  = $this->createList('owner');
        $note  = $this->json($this->api('POST', '/dashboard/notes', $owner, ['title' => 'recent']))['id'];
        $todo  = $this->json($this->api('POST', '/dashboard/todos', $owner, ['text' => 'alive']))['id'];
        $this->api('DELETE', '/dashboard/shopping-lists/' . $list['id'], $owner);
        $this->api('DELETE', '/dashboard/notes/' . $note, $owner);

        $connection = $this->em()->getConnection();
        $connection->executeStatement('UPDATE shopping_list SET deleted_at = DATE_SUB(NOW(), INTERVAL 31 DAY)');

        $tester = new CommandTester((new Application(static::$kernel))->find('app:purge-trash'));
        self::assertSame(0, $tester->execute(['--older-than' => '30d']));

        self::assertSame(0, (int) $connection->fetchOne('SELECT COUNT(*) FROM shopping_list'));
        self::assertSame(0, (int) $connection->fetchOne('SELECT COUNT(*) FROM shopping_list_product'));
        self::assertSame(1, (int) $connection->fetchOne('SELECT COUNT(*) FROM note'), 'note trashed today stays');
        self::assertSame(1, (int) $connection->fetchOne('SELECT COUNT(*) FROM todo_item WHERE id = ?', [$todo]));

        self::assertSame(0, $tester->execute(['--older-than' => '1h']));
        self::assertSame(1, (int) $connection->fetchOne('SELECT COUNT(*) FROM note'), '1h cutoff: note deleted seconds ago stays');
    }
}
