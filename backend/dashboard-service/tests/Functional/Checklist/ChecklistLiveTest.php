<?php

declare(strict_types=1);

namespace App\Tests\Functional\Checklist;

use MyDashboard\Shared\Message\LiveChange;
use Symfony\Component\Messenger\Transport\InMemory\InMemoryTransport;

/** L2 (E7, SR-L40): a checklist change only says "the feed moved", to the template participants, after the commit. */
final class ChecklistLiveTest extends ChecklistTestCase
{
    private const A = '/i/' . self::INSTANCE_A . '/u/';

    public function testParticipantsGetOnlyTheFeedHint(): void
    {
        $this->live();
        $fixture = $this->createTemplate('user-a');
        $created = $this->live();
        self::assertNotEmpty($created);
        foreach ($created as $change) {
            self::assertSame('ChecklistFeedAdvanced', $change->envelope['event']);
            self::assertSame([self::A . 'user-a'], $change->topics);
            self::assertNull($change->envelope['resourceId'], 'E7 carries no id');
            self::assertNull($change->envelope['version'], 'E7 carries no version');
            self::assertNull($change->envelope['actorId']);
        }

        self::assertSame(200, $this->share($fixture['template'], 'user-b')->getStatusCode());
        $topics = array_merge(...array_map(static fn (LiveChange $c): array => $c->topics, $this->live()));
        self::assertContains(self::A . 'user-b', $topics);
        self::assertContains(self::A . 'user-a', $topics);

        $this->unshare($fixture['template'], 'user-b');
        $topics = array_merge(...array_map(static fn (LiveChange $c): array => $c->topics, $this->live()));
        self::assertContains(self::A . 'user-b', $topics, 'the revoked user is told to sync (feed: access_revoked)');
        foreach ($this->live() as $change) {
            self::fail('nothing left over');
        }
    }

    public function testNoE1ToE6ForChecklists(): void
    {
        $this->live();
        $this->createTemplate('user-a');

        foreach ($this->live() as $change) {
            self::assertSame('ChecklistFeedAdvanced', $change->envelope['event']);
        }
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
