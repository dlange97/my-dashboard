<?php

declare(strict_types=1);

namespace App\Tests\Functional;

use App\Tests\Support\AuthServiceFake;
use MyDashboard\Shared\Message\ResourceShared;
use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Component\Console\Tester\CommandTester;
use Symfony\Component\Messenger\Transport\InMemory\InMemoryTransport;

/**
 * Sharing of notes, todos and shopping lists; ResourceShared (K5) goes to the in-memory transport in tests.
 */
final class SharingTest extends DashboardWebTestCase
{
    /** @return iterable<string, array{string, array<string, mixed>}> */
    public static function resources(): iterable
    {
        yield 'note' => ['/dashboard/notes', ['title' => 'Shared note']];
        yield 'todo' => ['/dashboard/todos', ['text' => 'Shared todo']];
        yield 'list' => ['/dashboard/shopping-lists', ['name' => 'Shared list']];
    }

    /**
     * @param array<string, mixed> $payload
     */
    #[\PHPUnit\Framework\Attributes\DataProvider('resources')]
    public function testShareAndUnshare(string $base, array $payload): void
    {
        $owner = $this->token('owner');
        $guest = $this->token('guest');

        $created = $this->api('POST', $base, $owner, $payload);
        self::assertSame(201, $created->getStatusCode(), (string) $created->getContent());
        $id = $this->json($created)['id'];

        self::assertSame(422, $this->api('POST', $base . '/' . $id . '/share', $owner, [])->getStatusCode());
        $self = $this->api('POST', $base . '/' . $id . '/share', $owner, ['userId' => 'owner']);
        self::assertSame(422, $self->getStatusCode());
        self::assertSame('userId', $this->json($self)['violations'][0]['propertyPath']);
        self::assertSame(403, $this->api('POST', $base . '/' . $id . '/share', $guest, ['userId' => 'guest'])->getStatusCode());

        $shared = $this->api('POST', $base . '/' . $id . '/share', $owner, ['userId' => 'guest']);
        self::assertSame(200, $shared->getStatusCode(), (string) $shared->getContent());
        self::assertSame(['guest'], $this->json($shared)['sharedWithUserIds']);

        /** @var InMemoryTransport $transport */
        $transport = static::getContainer()->get('messenger.transport.async');
        $sent = $transport->getSent();
        self::assertCount(1, $sent, 'share publishes exactly one ResourceShared');
        $event = $sent[0]->getMessage();
        self::assertInstanceOf(ResourceShared::class, $event);
        self::assertSame((string) $id, $event->resourceId);
        self::assertSame('guest', $event->recipientUserId);
        self::assertSame('owner', $event->sharedByUserId);
        self::assertSame(self::INSTANCE_A, $event->instanceId);

        self::assertCount(1, $this->json($this->api('GET', $base, $guest)), 'guest sees the shared resource');

        $unshared = $this->api('DELETE', $base . '/' . $id . '/share/guest', $owner);
        self::assertSame([], $this->json($unshared)['sharedWithUserIds']);
        self::assertCount(0, $this->json($this->api('GET', $base, $guest)));
    }

    /**
     * SR-C21 / SEC-15 (reproduction): before W10 any syntactically valid user ID was accepted and notified,
     * including users of another instance. Unknown, inactive and other-instance users now get one identical
     * 422 `share_target_invalid`; nothing is stored and nothing is published.
     *
     * @param array<string, mixed> $payload
     */
    #[\PHPUnit\Framework\Attributes\DataProvider('resources')]
    public function testRecipientMustBeAnActiveMemberOfTheResourceInstance(string $base, array $payload): void
    {
        AuthServiceFake::user('foreign', [self::INSTANCE_B]);
        AuthServiceFake::user('inactive', [self::INSTANCE_A], active: false);
        AuthServiceFake::unknown('ghost');
        $owner = $this->token('owner');
        $id    = $this->json($this->api('POST', $base, $owner, $payload))['id'];

        $bodies = [];
        foreach (['foreign', 'inactive', 'ghost'] as $recipient) {
            $response = $this->api('POST', $base . '/' . $id . '/share', $owner, ['userId' => $recipient]);
            self::assertSame(422, $response->getStatusCode(), $recipient . ': ' . $response->getContent());
            $body = $this->json($response);
            self::assertSame('share_target_invalid', $body['code'], $recipient);
            /** @var InMemoryTransport $transport */
            $transport = static::getContainer()->get('messenger.transport.async');
            self::assertCount(0, $transport->getSent(), $recipient . ': no ResourceShared for a refused recipient');
            unset($body['requestId']);
            $bodies[$recipient] = $body;
        }
        self::assertSame($bodies['foreign'], $bodies['inactive'], 'no oracle: inactive = foreign');
        self::assertSame($bodies['foreign'], $bodies['ghost'], 'no oracle: unknown = foreign');

        // auth-service was asked with the caller's own token, for the instance of the resource.
        self::assertCount(3, AuthServiceFake::$calls);
        foreach (AuthServiceFake::$calls as $call) {
            self::assertSame('GET', $call['method']);
            self::assertSame('Bearer ' . $owner, $call['authorization']);
            self::assertSame(self::INSTANCE_A, $call['instanceId']);
        }

        self::assertSame([[]], array_column($this->json($this->api('GET', $base, $owner)), 'sharedWithUserIds'), 'nothing stored');
    }

    /** SR-C21: fail closed. auth-service down = 503 `auth_unavailable`, nothing stored, nothing published. */
    public function testAuthServiceUnavailableRefusesTheShare(): void
    {
        AuthServiceFake::down();
        $owner = $this->token('owner');
        $list  = $this->createList('owner');

        $response = $this->api('POST', '/dashboard/shopping-lists/' . $list['id'] . '/share', $owner, ['userId' => 'guest']);

        self::assertSame(503, $response->getStatusCode(), (string) $response->getContent());
        self::assertSame('auth_unavailable', $this->json($response)['code']);
        self::assertSame('5', $response->headers->get('Retry-After'));
        self::assertSame('[]', (string) $this->em()->getConnection()->fetchOne('SELECT shared_with_user_ids FROM shopping_list WHERE id = ?', [$list['id']]));
        /** @var InMemoryTransport $transport */
        $transport = static::getContainer()->get('messenger.transport.async');
        self::assertCount(0, $transport->getSent());
    }

    /** Sharing again with the same user is a no-op: 200, no second ResourceShared, no second auth call. */
    public function testResharingIsIdempotent(): void
    {
        $owner = $this->token('owner');
        $list  = $this->createList('owner');
        $uri   = '/dashboard/shopping-lists/' . $list['id'] . '/share';

        self::assertSame(200, $this->api('POST', $uri, $owner, ['userId' => 'guest'])->getStatusCode());
        /** @var InMemoryTransport $transport */
        $transport = static::getContainer()->get('messenger.transport.async');
        self::assertCount(1, $transport->getSent());

        // The test client reboots the kernel per request: the transport now holds only the second request.
        $again = $this->api('POST', $uri, $owner, ['userId' => 'guest']);
        self::assertSame(200, $again->getStatusCode());
        self::assertSame(['guest'], $this->json($again)['sharedWithUserIds']);
        /** @var InMemoryTransport $transport */
        $transport = static::getContainer()->get('messenger.transport.async');
        self::assertCount(0, $transport->getSent(), 'no second ResourceShared');
        self::assertCount(1, AuthServiceFake::$calls, 'no second auth call');
    }

    /** Web callers authenticate with the jwt_token cookie: that token is forwarded to auth-service. */
    public function testCookieSessionTokenIsForwarded(): void
    {
        $owner = $this->token('owner');
        $list  = $this->createList('owner');

        $this->client->getCookieJar()->set(new \Symfony\Component\BrowserKit\Cookie('jwt_token', $owner));
        $this->client->request(
            'POST',
            '/dashboard/shopping-lists/' . $list['id'] . '/share',
            server: ['CONTENT_TYPE' => 'application/json', 'HTTP_X_INSTANCE_ID' => self::INSTANCE_A],
            content: '{"userId":"guest"}',
        );

        self::assertSame(200, $this->client->getResponse()->getStatusCode(), (string) $this->client->getResponse()->getContent());
        self::assertSame('Bearer ' . $owner, AuthServiceFake::$calls[0]['authorization'] ?? null);
    }

    public function testLoadFixturesCommand(): void
    {
        $tester = new CommandTester((new Application(static::$kernel))->find('app:load-fixtures'));

        self::assertSame(0, $tester->execute(['--user-id' => 'fixture-user', '--clear' => true]));
        self::assertGreaterThan(0, (int) $this->em()->getConnection()->fetchOne('SELECT COUNT(*) FROM shopping_list'));
    }
}
