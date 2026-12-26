<?php

declare(strict_types=1);

namespace App\Tests\Functional;

use App\Tests\Support\AuthServiceFake;
use MyDashboard\Shared\Message\ResourceShared;
use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Component\Console\Tester\CommandTester;
use Symfony\Component\Messenger\Transport\InMemory\InMemoryTransport;

/**
 * K6 (trash 30 days) and K5 (ResourceShared over Messenger) for events.
 */
final class EventTrashAndSharingEventsTest extends EventsWebTestCase
{
    private function createEvent(string $title = 'Meetup'): int
    {
        $response = $this->api('POST', '/events', $this->token('owner'), [
            'title'   => $title,
            'startAt' => '2030-01-10T18:00:00+00:00',
        ]);
        self::assertSame(201, $response->getStatusCode(), (string) $response->getContent());

        return (int) $this->json($response)['id'];
    }

    public function testDeleteMovesToTrashAndRestoreBringsItBack(): void
    {
        $owner = $this->token('owner');
        $guest = $this->token('guest');
        $id    = $this->createEvent();
        self::assertSame(200, $this->api('POST', '/events/' . $id . '/share', $owner, ['userId' => 'guest'])->getStatusCode());

        self::assertSame(204, $this->api('DELETE', '/events/' . $id, $owner)->getStatusCode());
        self::assertSame(404, $this->api('GET', '/events/' . $id, $owner)->getStatusCode());
        self::assertCount(0, $this->json($this->api('GET', '/events', $owner)));
        self::assertCount(0, $this->json($this->api('GET', '/events', $guest)), 'shared user does not see trashed event');

        $trash = $this->json($this->api('GET', '/events?trash=1', $owner));
        self::assertSame(1, $trash['pagination']['total']);
        self::assertSame($id, $trash['items'][0]['id']);
        self::assertNotNull($trash['items'][0]['deletedAt']);

        // Only the owner sees and restores the trash, also for shared events.
        self::assertSame(0, $this->json($this->api('GET', '/events?trash=1', $guest))['pagination']['total']);
        self::assertSame(404, $this->api('POST', '/events/' . $id . '/restore', $guest)->getStatusCode());
        $viewer = $this->token('owner', ['events.view']);
        self::assertSame(403, $this->api('POST', '/events/' . $id . '/restore', $viewer)->getStatusCode());

        $restored = $this->api('POST', '/events/' . $id . '/restore', $owner);
        self::assertSame(200, $restored->getStatusCode(), (string) $restored->getContent());
        self::assertNull($this->json($restored)['deletedAt']);
        self::assertSame(200, $this->api('GET', '/events/' . $id, $owner)->getStatusCode());
        self::assertSame(404, $this->api('POST', '/events/' . $id . '/restore', $owner)->getStatusCode(), 'not in trash any more');
    }

    public function testTrashIsInstanceScopedAndPaginated(): void
    {
        $owner = $this->token('owner');
        foreach (['a', 'b', 'c'] as $title) {
            $this->api('DELETE', '/events/' . $this->createEvent($title), $owner);
        }

        $page = $this->json($this->api('GET', '/events?trash=1&page=2&perPage=2', $owner));
        self::assertCount(1, $page['items']);
        self::assertSame(['page' => 2, 'perPage' => 2, 'total' => 3, 'totalPages' => 2], $page['pagination']);

        $multi = $this->token('owner', instances: [self::INSTANCE_A, self::INSTANCE_B]);
        self::assertSame(0, $this->json($this->api('GET', '/events?trash=1', $multi, instanceId: self::INSTANCE_B))['pagination']['total']);
    }

    public function testPurgeTrashDeletesOnlyOldItems(): void
    {
        $owner = $this->token('owner');
        $old   = $this->createEvent('old');
        $fresh = $this->createEvent('fresh');
        $this->createEvent('alive');
        $this->api('DELETE', '/events/' . $old, $owner);
        $this->api('DELETE', '/events/' . $fresh, $owner);
        $connection = $this->em()->getConnection();
        $connection->executeStatement('UPDATE event SET deleted_at = DATE_SUB(NOW(), INTERVAL 31 DAY) WHERE id = ?', [$old]);

        $tester = new CommandTester((new Application(static::$kernel))->find('app:purge-trash'));
        self::assertSame(1, $tester->execute(['--older-than' => 'abc']));
        self::assertSame(0, $tester->execute(['--dry-run' => true]));
        self::assertSame(3, (int) $connection->fetchOne('SELECT COUNT(*) FROM event'));
        self::assertSame(0, $tester->execute([]));

        self::assertSame(['alive', 'fresh'], $connection->fetchFirstColumn('SELECT title FROM event ORDER BY title'));
    }

    public function testSharingPublishesResourceShared(): void
    {
        $id = $this->createEvent('Party');
        self::assertSame(200, $this->api('POST', '/events/' . $id . '/share', $this->token('owner'), ['userId' => 'guest'])->getStatusCode());

        /** @var InMemoryTransport $transport */
        $transport = static::getContainer()->get('messenger.transport.async');
        $sent = $transport->getSent();
        self::assertCount(1, $sent);
        $event = $sent[0]->getMessage();
        self::assertInstanceOf(ResourceShared::class, $event);
        self::assertSame('event', $event->resourceType);
        self::assertSame((string) $id, $event->resourceId);
        self::assertSame('guest', $event->recipientUserId);
        self::assertSame('owner', $event->sharedByUserId);
        self::assertSame(self::INSTANCE_A, $event->instanceId);
    }

    /**
     * SR-C21 / SEC-15 (reproduction): an event could be shared with any user ID, also from another instance.
     * Unknown, inactive and other-instance users now get one identical 422 `share_target_invalid`.
     */
    public function testRecipientMustBeAnActiveMemberOfTheEventInstance(): void
    {
        AuthServiceFake::user('foreign', [self::INSTANCE_B]);
        AuthServiceFake::user('inactive', [self::INSTANCE_A], active: false);
        AuthServiceFake::unknown('ghost');
        $owner = $this->token('owner');
        $id    = $this->createEvent('Party');

        $bodies = [];
        foreach (['foreign', 'inactive', 'ghost'] as $recipient) {
            $response = $this->api('POST', '/events/' . $id . '/share', $owner, ['userId' => $recipient]);
            self::assertSame(422, $response->getStatusCode(), $recipient . ': ' . $response->getContent());
            $body = $this->json($response);
            self::assertSame('share_target_invalid', $body['code']);
            /** @var InMemoryTransport $transport */
            $transport = static::getContainer()->get('messenger.transport.async');
            self::assertCount(0, $transport->getSent(), $recipient);
            unset($body['requestId']);
            $bodies[$recipient] = $body;
        }
        self::assertSame($bodies['foreign'], $bodies['inactive']);
        self::assertSame($bodies['foreign'], $bodies['ghost']);
        foreach (AuthServiceFake::$calls as $call) {
            self::assertSame('Bearer ' . $owner, $call['authorization']);
            self::assertSame(self::INSTANCE_A, $call['instanceId']);
        }
        self::assertSame('[]', (string) $this->em()->getConnection()->fetchOne('SELECT shared_with_user_ids FROM event WHERE id = ?', [$id]));
    }

    public function testAuthServiceUnavailableRefusesTheShare(): void
    {
        AuthServiceFake::down();
        $id = $this->createEvent('Party');

        $response = $this->api('POST', '/events/' . $id . '/share', $this->token('owner'), ['userId' => 'guest']);

        self::assertSame(503, $response->getStatusCode(), (string) $response->getContent());
        self::assertSame('auth_unavailable', $this->json($response)['code']);
        /** @var InMemoryTransport $transport */
        $transport = static::getContainer()->get('messenger.transport.async');
        self::assertCount(0, $transport->getSent());
        self::assertSame('[]', (string) $this->em()->getConnection()->fetchOne('SELECT shared_with_user_ids FROM event WHERE id = ?', [$id]));
    }

    public function testResharingIsIdempotent(): void
    {
        $id  = $this->createEvent('Party');
        $uri = '/events/' . $id . '/share';
        self::assertSame(200, $this->api('POST', $uri, $this->token('owner'), ['userId' => 'guest'])->getStatusCode());

        $again = $this->api('POST', $uri, $this->token('owner'), ['userId' => 'guest']);

        self::assertSame(200, $again->getStatusCode());
        self::assertSame(['guest'], $this->json($again)['sharedWithUserIds']);
        /** @var InMemoryTransport $transport */
        $transport = static::getContainer()->get('messenger.transport.async');
        self::assertCount(0, $transport->getSent(), 'no second ResourceShared');
        self::assertCount(1, AuthServiceFake::$calls);
    }
}
