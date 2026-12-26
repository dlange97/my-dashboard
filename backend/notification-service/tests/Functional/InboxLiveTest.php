<?php

declare(strict_types=1);

namespace App\Tests\Functional;

use MyDashboard\Shared\Message\LiveChange;
use Symfony\Component\Messenger\Transport\InMemory\InMemoryTransport;

/** L2 (E8): inbox changes send a live update to the recipient only, with the unread count of that instance. */
final class InboxLiveTest extends NotificationWebTestCase
{
    public function testEveryInboxChangeNotifiesTheRecipientOnly(): void
    {
        $user = $this->token('user-a');

        $created = $this->api('POST', '/notification/inbox', $user, ['title' => 'Hi', 'body' => 'There']);
        self::assertSame(201, $created->getStatusCode());
        $this->assertInboxChange(1);
        $id = $this->json($created)['id'];

        self::assertSame(200, $this->api('PATCH', '/notification/inbox/' . $id . '/read', $user)->getStatusCode());
        $this->assertInboxChange(0);

        self::assertSame(204, $this->api('DELETE', '/notification/inbox', $user)->getStatusCode());
        $this->assertInboxChange(0);
    }

    public function testAForeignUserChangesNothing(): void
    {
        $id = $this->json($this->api('POST', '/notification/inbox', $this->token('user-a'), ['title' => 'Hi', 'body' => 'x']))['id'];

        self::assertSame(403, $this->api('PATCH', '/notification/inbox/' . $id . '/read', $this->token('user-b'))->getStatusCode());
        self::assertSame([], $this->sent());
    }

    private function assertInboxChange(int $unread): void
    {
        $sent = $this->sent();
        self::assertCount(1, $sent);
        $change = $sent[0];
        self::assertSame(['/i/' . self::INSTANCE_A . '/u/user-a'], $change->topics);
        self::assertSame('InboxChanged', $change->envelope['event']);
        self::assertSame('inbox', $change->envelope['resourceType']);
        self::assertSame($unread, $change->envelope['unreadCount']);
        self::assertNull($change->envelope['actorId']);
        self::assertStringNotContainsString('Hi', (string) json_encode($change->envelope), 'no business data');
    }

    /** @return list<LiveChange> */
    private function sent(): array
    {
        $transport = static::getContainer()->get('messenger.transport.live');
        self::assertInstanceOf(InMemoryTransport::class, $transport);
        $messages = array_map(static fn ($e): object => $e->getMessage(), $transport->getSent());
        $transport->reset();

        return array_values(array_filter($messages, static fn (object $m): bool => $m instanceof LiveChange));
    }
}
