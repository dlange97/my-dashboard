<?php

declare(strict_types=1);

namespace App\Tests\Functional;

use App\Tests\Functional\Checklist\ChecklistTestCase;
use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Component\Console\Tester\CommandTester;

/** A todo with an attached shopping list / checklist run: access, isolation, trash and purge. */
final class TodoLinksTest extends ChecklistTestCase
{
    private function todo(string $owner = 'owner', ?string $sharedWith = null): int
    {
        $response = $this->api('POST', '/dashboard/todos', $this->token($owner), ['text' => 'Party']);
        self::assertSame(201, $response->getStatusCode(), (string) $response->getContent());
        $id = (int) $this->json($response)['id'];
        if ($sharedWith !== null) {
            self::assertSame(200, $this->api('POST', "/dashboard/todos/$id/share", $this->token($owner), ['userId' => $sharedWith])->getStatusCode());
        }

        return $id;
    }

    private function startOwnRun(string $owner): string
    {
        return $this->startRun($this->createTemplate($owner), $owner)['run'];
    }

    private function makeList(string $owner): int
    {
        return (int) $this->createList($owner)['id'];
    }

    /** @return array<string, mixed> */
    private function view(int $todoId, string $token): array
    {
        foreach ($this->json($this->api('GET', '/dashboard/todos', $token)) as $todo) {
            if ($todo['id'] === $todoId) {
                return $todo;
            }
        }
        self::fail('Todo not listed.');
    }

    private function attachList(int $todo, int $list, string $token): int
    {
        return $this->api('PUT', "/dashboard/todos/$todo/shopping-list", $token, ['shoppingListId' => $list])->getStatusCode();
    }

    private function attachRun(int $todo, string $run, string $token): int
    {
        return $this->api('PUT', "/dashboard/todos/$todo/checklist-run", $token, ['checklistRunId' => $run])->getStatusCode();
    }

    public function testAttachAndDetachBoth(): void
    {
        $owner = $this->token('owner');
        $todo = $this->todo();
        $list = $this->makeList('owner');
        $run = $this->startOwnRun('owner');

        self::assertFalse($this->view($todo, $owner)['hasShoppingList']);
        self::assertSame(200, $this->attachList($todo, $list, $owner));
        self::assertSame(200, $this->attachRun($todo, $run, $owner));

        $view = $this->view($todo, $owner);
        self::assertSame($list, $view['shoppingListId']);
        self::assertSame($run, $view['checklistRunId']);
        self::assertTrue($view['hasShoppingList']);
        self::assertTrue($view['hasChecklistRun']);

        $detached = $this->json($this->api('DELETE', "/dashboard/todos/$todo/shopping-list", $owner));
        self::assertFalse($detached['hasShoppingList']);
        self::assertSame($run, $detached['checklistRunId']);
        self::assertFalse($this->json($this->api('DELETE', "/dashboard/todos/$todo/checklist-run", $owner))['hasChecklistRun']);
        self::assertSame(200, $this->api('GET', "/dashboard/shopping-lists/$list", $owner)->getStatusCode(), 'the list itself stays');
    }

    public function testForeignUnknownTrashedAndOtherInstanceTargetsAreIndistinguishable(): void
    {
        $owner = $this->token('owner');
        $todo = $this->todo();
        $foreign = $this->makeList('stranger');
        $trashed = $this->makeList('owner');
        self::assertSame(204, $this->api('DELETE', "/dashboard/shopping-lists/$trashed", $owner)->getStatusCode());
        $elsewhere = (int) $this->createList('owner', self::INSTANCE_B)['id'];

        $answers = [];
        foreach ([$foreign, $trashed, $elsewhere, 999999] as $id) {
            $response = $this->api('PUT', "/dashboard/todos/$todo/shopping-list", $owner, ['shoppingListId' => $id]);
            self::assertSame(422, $response->getStatusCode(), (string) $response->getContent());
            $answers[] = $this->json($response)['violations'];
        }
        self::assertCount(1, array_unique(array_map('serialize', $answers)));

        self::assertSame(422, $this->attachRun($todo, $this->startOwnRun('stranger'), $owner));
        self::assertSame(422, $this->attachRun($todo, self::id(), $owner));
        $view = $this->view($todo, $owner);
        self::assertFalse($view['hasShoppingList']);
        self::assertFalse($view['hasChecklistRun']);
    }

    public function testRunOfAnotherInstanceCannotBeAttached(): void
    {
        $both = [self::INSTANCE_A, self::INSTANCE_B];
        $run = $this->startRun($this->createTemplate('owner', instance: self::INSTANCE_B), 'owner', self::INSTANCE_B)['run'];
        $todo = $this->todo();

        self::assertSame(422, $this->attachRun($todo, $run, $this->token('owner', instances: $both, instanceId: self::INSTANCE_A)));
    }

    public function testSharedTodoDoesNotExposeAnUnsharedTarget(): void
    {
        $owner = $this->token('owner');
        $guest = $this->token('guest');
        $todo = $this->todo(sharedWith: 'guest');
        $list = $this->makeList('owner');
        $fixture = $this->createTemplate('owner');
        $run = $this->startRun($fixture, 'owner')['run'];
        $this->attachList($todo, $list, $owner);
        $this->attachRun($todo, $run, $owner);

        $view = $this->view($todo, $guest);
        self::assertNull($view['shoppingListId']);
        self::assertNull($view['checklistRunId']);
        self::assertTrue($view['hasShoppingList']);
        self::assertTrue($view['hasChecklistRun']);
        self::assertSame(403, $this->api('GET', "/dashboard/shopping-lists/$list", $guest)->getStatusCode());
        self::assertSame(404, $this->api('GET', "/dashboard/checklists/runs/$run", $guest)->getStatusCode());

        // Neither removed nor overwritten by somebody who cannot see it.
        self::assertSame(403, $this->api('DELETE', "/dashboard/todos/$todo/shopping-list", $guest)->getStatusCode());
        self::assertSame(403, $this->attachList($todo, $this->makeList('guest'), $guest));
        self::assertSame(403, $this->api('DELETE', "/dashboard/todos/$todo/checklist-run", $guest)->getStatusCode());
        self::assertSame(403, $this->attachRun($todo, $this->startOwnRun('guest'), $guest));

        $this->shareListDirectly($list, ['guest']);
        self::assertSame(200, $this->share($fixture['template'], 'guest', 'owner')->getStatusCode());
        $view = $this->view($todo, $guest);
        self::assertSame($list, $view['shoppingListId']);
        self::assertSame($run, $view['checklistRunId']);
        self::assertSame(200, $this->api('DELETE', "/dashboard/todos/$todo/shopping-list", $guest)->getStatusCode());
    }

    public function testCollaboratorMayAttachTheirOwnListToAnEmptySlot(): void
    {
        $todo = $this->todo(sharedWith: 'guest');
        $list = $this->makeList('guest');

        self::assertSame(200, $this->attachList($todo, $list, $this->token('guest')));
        self::assertNull($this->view($todo, $this->token('owner'))['shoppingListId']);
        self::assertSame(200, $this->api('DELETE', "/dashboard/todos/$todo/shopping-list", $this->token('owner'))->getStatusCode(), 'the todo owner may detach');
    }

    public function testPermissions(): void
    {
        $owner = $this->token('owner');
        $todo = $this->todo();
        $list = $this->makeList('owner');
        $run = $this->startOwnRun('owner');

        self::assertSame(403, $this->attachList($todo, $list, $this->token('owner', ['todos.view', 'shopping.view'])), 'todos.manage');
        self::assertSame(422, $this->attachList($todo, $list, $this->token('owner', ['todos.view', 'todos.manage'])), 'shopping.view');
        self::assertSame(422, $this->attachRun($todo, $run, $this->token('owner', ['todos.view', 'todos.manage'])), 'checklists.view');
        self::assertSame(403, $this->attachList($todo, $list, $this->token('stranger')), 'foreign todo');

        self::assertSame(200, $this->attachList($todo, $list, $owner));
        $without = $this->view($todo, $this->token('owner', ['todos.view']));
        self::assertNull($without['shoppingListId']);
        self::assertTrue($without['hasShoppingList']);
    }

    public function testPatchDoesNotAcceptTheLinkFields(): void
    {
        $owner = $this->token('owner');
        $todo = $this->todo();
        $foreign = $this->makeList('stranger');

        $this->api('PATCH', "/dashboard/todos/$todo", $owner, ['text' => 'x', 'shoppingListId' => $foreign, 'shoppingList' => $foreign]);

        self::assertFalse($this->view($todo, $owner)['hasShoppingList']);
    }

    public function testInvalidInput(): void
    {
        $owner = $this->token('owner');
        $todo = $this->todo();

        self::assertSame(422, $this->api('PUT', "/dashboard/todos/$todo/shopping-list", $owner, [])->getStatusCode());
        self::assertSame(422, $this->api('PUT', "/dashboard/todos/$todo/checklist-run", $owner, ['checklistRunId' => 'nope'])->getStatusCode());
    }

    public function testTrashAndPurge(): void
    {
        $owner = $this->token('owner');
        $todo = $this->todo();
        $list = $this->makeList('owner');
        $this->attachList($todo, $list, $owner);

        // A trashed todo keeps its attachment.
        self::assertSame(204, $this->api('DELETE', "/dashboard/todos/$todo", $owner)->getStatusCode());
        self::assertSame($list, $this->json($this->api('POST', "/dashboard/todos/$todo/restore", $owner))['shoppingListId']);

        // A trashed list is hidden and comes back with a restore.
        $this->api('DELETE', "/dashboard/shopping-lists/$list", $owner);
        $view = $this->view($todo, $owner);
        self::assertNull($view['shoppingListId']);
        self::assertTrue($view['hasShoppingList']);
        $this->api('POST', "/dashboard/shopping-lists/$list/restore", $owner);
        self::assertSame($list, $this->view($todo, $owner)['shoppingListId']);

        // A purged list leaves the todo without an attachment.
        $this->api('DELETE', "/dashboard/shopping-lists/$list", $owner);
        $this->db()->executeStatement("UPDATE shopping_list SET deleted_at = '2020-01-01 00:00:00' WHERE id = ?", [$list]);
        $application = new Application(static::$kernel);
        $tester = new CommandTester($application->find('app:purge-trash'));
        self::assertSame(0, $tester->execute([]), $tester->getDisplay());
        self::assertFalse($this->view($todo, $owner)['hasShoppingList']);
    }

    public function testTrashedAndDeletedRun(): void
    {
        $owner = $this->token('owner');
        $todo = $this->todo();
        $run = $this->startOwnRun('owner');
        $this->attachRun($todo, $run, $owner);

        $this->db()->executeStatement("UPDATE checklist_run SET deleted_at = '2020-01-01 00:00:00' WHERE id = ?", [$run]);
        self::assertNull($this->view($todo, $owner)['checklistRunId']);
        $application = new Application(static::$kernel);
        $tester = new CommandTester($application->find('app:checklists:purge'));
        self::assertSame(0, $tester->execute([]), $tester->getDisplay());
        self::assertFalse($this->view($todo, $owner)['hasChecklistRun']);
    }
}
