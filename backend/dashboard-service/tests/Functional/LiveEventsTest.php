<?php

declare(strict_types=1);

namespace App\Tests\Functional;

use App\Entity\TodoItem;
use MyDashboard\Shared\Message\LiveChange;
use Symfony\Component\Messenger\Transport\InMemory\InMemoryTransport;

/**
 * L2: E1-E6 and `version` from the dashboard aggregates (SR-L09, SR-L10, SR-L15, SR-L17, SR-L18).
 * Recipients are the owner and the users the resource is shared with, on their instance topic only.
 */
final class LiveEventsTest extends DashboardWebTestCase
{
    private const A = '/i/' . self::INSTANCE_A . '/u/';

    public function testLifecycleOfASharedTodo(): void
    {
        $owner = $this->token('owner');
        $this->live();

        $created = $this->json($this->api('POST', '/dashboard/todos', $owner, ['text' => 'Buy milk']));
        self::assertSame(1, $created['version']);
        $id = (string) $created['id'];
        $this->assertEvents([['ResourceCreated', [self::A . 'owner'], 1]], $id);

        $shared = $this->json($this->api('POST', '/dashboard/todos/' . $id . '/share', $owner, ['userId' => 'guest']));
        self::assertSame(2, $shared['version']);
        $this->assertEvents([['ResourceAccessGranted', [self::A . 'guest'], 2], ['ResourceUpdated', [self::A . 'owner'], 2]], $id);

        $updated = $this->json($this->api('PATCH', '/dashboard/todos/' . $id . '/toggle', $owner));
        self::assertSame(3, $updated['version']);
        $events = $this->assertEvents([['ResourceUpdated', [self::A . 'owner', self::A . 'guest'], 3]], $id);
        self::assertSame('owner', $events[0]->envelope['actorId'], 'K30: the actor is a participant');
        self::assertStringNotContainsString('milk', (string) json_encode($events[0]->envelope), 'no business data');

        $this->api('DELETE', '/dashboard/todos/' . $id . '/share/guest', $owner);
        $revoked = $this->assertEvents([['ResourceAccessRevoked', [self::A . 'guest'], null], ['ResourceUpdated', [self::A . 'owner'], 4]], $id);
        self::assertNull($revoked[0]->envelope['actorId'], 'E6 names nobody');

        $this->api('PATCH', '/dashboard/todos/' . $id . '/toggle', $owner);
        $this->assertEvents([['ResourceUpdated', [self::A . 'owner'], 5]], $id, 'the former recipient gets nothing more');

        self::assertSame(204, $this->api('DELETE', '/dashboard/todos/' . $id, $owner)->getStatusCode());
        $this->assertEvents([['ResourceDeleted', [self::A . 'owner'], 6]], $id);

        self::assertSame(200, $this->api('POST', '/dashboard/todos/' . $id . '/restore', $owner)->getStatusCode());
        $this->assertEvents([['ResourceRestored', [self::A . 'owner'], 7]], $id);
    }

    public function testOriginOnlyOnTheActorsTopic(): void
    {
        $owner = $this->token('owner');
        $id = (string) $this->json($this->api('POST', '/dashboard/todos', $owner, ['text' => 'x']))['id'];
        $this->api('POST', '/dashboard/todos/' . $id . '/share', $owner, ['userId' => 'guest']);
        $this->live();

        $this->client->request('PATCH', '/dashboard/todos/' . $id . '/toggle', server: [
            'HTTP_AUTHORIZATION' => 'Bearer ' . $owner,
            'HTTP_X_INSTANCE_ID' => self::INSTANCE_A,
            'HTTP_X_CLIENT_ORIGIN' => 'tab-0123456789',
        ]);

        $sent = $this->live();
        self::assertCount(1, $sent);
        self::assertSame([self::A . 'owner'], $sent[0]->originTopics);
        self::assertSame('tab-0123456789', $sent[0]->originId);

        foreach (["bad\nvalue1", str_repeat('a', 200), '{"x":1}'] as $bad) {
            $this->client->request('PATCH', '/dashboard/todos/' . $id . '/toggle', server: [
                'HTTP_AUTHORIZATION' => 'Bearer ' . $owner,
                'HTTP_X_INSTANCE_ID' => self::INSTANCE_A,
                'HTTP_X_CLIENT_ORIGIN' => $bad,
            ]);
            $sent = $this->live();
            self::assertNull($sent[0]->originId, 'an invalid X-Client-Origin is dropped');
            self::assertSame([], $sent[0]->originTopics);
        }
    }

    public function testAProductChangeBumpsTheListVersion(): void
    {
        $owner = $this->token('user-a');
        $list = $this->createList();
        self::assertSame(1, $list['version']);
        $this->live();

        $product = $this->json($this->api('POST', '/dashboard/shopping-lists/' . $list['id'] . '/products', $owner, ['name' => 'Eggs']));
        unset($product);
        $events = $this->live();
        self::assertCount(1, $events);
        self::assertSame('ResourceUpdated', $events[0]->envelope['event']);
        self::assertSame('shopping-list', $events[0]->envelope['resourceType']);
        self::assertSame((string) $list['id'], $events[0]->envelope['resourceId']);
        self::assertSame(2, $events[0]->envelope['version']);

        $after = $this->json($this->api('GET', '/dashboard/shopping-lists/' . $list['id'], $owner));
        self::assertSame(2, $after['version']);
    }

    public function testNothingLeavesOnRollback(): void
    {
        $this->live();
        $em = $this->em();
        $em->getConnection()->beginTransaction();
        $todo = (new TodoItem())->setText('rolled back')->setOwnerId('owner');
        $todo->setInstanceId(self::INSTANCE_A);
        $em->persist($todo);
        $em->flush();
        self::assertSame([], $this->live(), 'staged until the outer commit');
        $em->getConnection()->rollBack();
        self::assertSame([], $this->live(), 'dropped on rollback');

        $em->getConnection()->beginTransaction();
        $todo = (new TodoItem())->setText('committed')->setOwnerId('owner');
        $todo->setInstanceId(self::INSTANCE_A);
        $em->persist($todo);
        $em->flush();
        $em->getConnection()->commit();
        self::assertCount(1, $this->live(), 'sent after the outer commit');
    }

    public function testOtherInstanceUsersGetNothing(): void
    {
        $this->live();
        $this->api('POST', '/dashboard/notes', $this->token('owner'), ['title' => 'n']);

        foreach ($this->live() as $change) {
            foreach ($change->topics as $topic) {
                self::assertStringStartsWith(self::A, $topic);
                self::assertStringNotContainsString(self::INSTANCE_B, $topic);
            }
        }
    }

    /**
     * @param list<array{0: string, 1: list<string>, 2: ?int}> $expected event, topics, version
     *
     * @return list<LiveChange>
     */
    private function assertEvents(array $expected, string $resourceId, string $message = ''): array
    {
        $sent = $this->live();
        $actual = array_map(static fn (LiveChange $c): array => [$c->envelope['event'], $c->topics, $c->envelope['version']], $sent);
        $sort = static function (array $rows): array {
            usort($rows, static fn (array $a, array $b): int => strcmp($a[0], $b[0]));

            return $rows;
        };
        self::assertSame($sort($expected), $sort($actual), $message);
        foreach ($sent as $change) {
            self::assertSame($resourceId, $change->envelope['resourceId']);
            self::assertSame(self::INSTANCE_A, $change->envelope['instanceId']);
        }
        usort($sent, static fn (LiveChange $a, LiveChange $b): int => strcmp((string) $a->envelope['event'], (string) $b->envelope['event']));

        return $sent;
    }

    /** @return list<LiveChange> */
    private function live(): array
    {
        $transport = static::getContainer()->get('messenger.transport.live');
        self::assertInstanceOf(InMemoryTransport::class, $transport);
        $messages = array_map(static fn ($e): object => $e->getMessage(), $transport->getSent());
        $transport->reset();

        return array_values(array_filter($messages, static fn (object $m): bool => $m instanceof LiveChange));
    }
}
