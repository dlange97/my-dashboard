<?php

declare(strict_types=1);

namespace App\Tests\Functional;

use MyDashboard\Shared\Message\LiveChange;
use Symfony\Component\Messenger\Transport\InMemory\InMemoryTransport;

/**
 * L2: E1-E6 and `version` from the events aggregates. Events go to the owner and the shared users;
 * map points and routes only to their owner, on the instance topic only.
 */
final class LiveEventsTest extends EventsWebTestCase
{
    private const A = '/i/' . self::INSTANCE_A . '/u/';

    public function testSharedEventLifecycle(): void
    {
        $owner = $this->token('owner');
        $this->live();

        $created = $this->json($this->api('POST', '/events', $owner, ['title' => 'Meetup', 'startAt' => '2030-01-10T18:00:00+00:00']));
        self::assertSame(1, $created['version']);
        $id = (string) $created['id'];
        $this->assertEvents([['ResourceCreated', [self::A . 'owner'], 1]], 'event', $id);

        self::assertSame(200, $this->api('POST', '/events/' . $id . '/share', $owner, ['userId' => 'guest'])->getStatusCode());
        $this->assertEvents([['ResourceAccessGranted', [self::A . 'guest'], 2], ['ResourceUpdated', [self::A . 'owner'], 2]], 'event', $id);

        $updated = $this->json($this->api('PATCH', '/events/' . $id, $owner, ['title' => 'Meetup #2']));
        self::assertSame(3, $updated['version']);
        $events = $this->assertEvents([['ResourceUpdated', [self::A . 'owner', self::A . 'guest'], 3]], 'event', $id);
        self::assertStringNotContainsString('Meetup', (string) json_encode($events[0]->envelope), 'no business data');

        self::assertSame(200, $this->api('DELETE', '/events/' . $id . '/share/guest', $owner)->getStatusCode());
        $this->assertEvents([['ResourceAccessRevoked', [self::A . 'guest'], null], ['ResourceUpdated', [self::A . 'owner'], 4]], 'event', $id);

        self::assertSame(204, $this->api('DELETE', '/events/' . $id, $owner)->getStatusCode());
        $this->assertEvents([['ResourceDeleted', [self::A . 'owner'], 5]], 'event', $id);
    }

    public function testPointsAndRoutesGoToTheOwnerOnly(): void
    {
        $token = $this->token('owner');
        $this->live();

        $point = $this->json($this->api('POST', '/events/points', $token, ['name' => 'Start', 'lat' => 52, 'lon' => 21.5]));
        self::assertSame(1, $point['version']);
        $this->assertEvents([['ResourceCreated', [self::A . 'owner'], 1]], 'map-point', (string) $point['id']);
        $patched = $this->json($this->api('PATCH', '/events/points/' . $point['id'], $token, ['name' => 'Finish']));
        self::assertSame(2, $patched['version']);
        $this->assertEvents([['ResourceUpdated', [self::A . 'owner'], 2]], 'map-point', (string) $point['id']);

        $route = $this->json($this->api('POST', '/events/routes', $token, ['name' => 'Loop']));
        self::assertSame(1, $route['version']);
        $this->assertEvents([['ResourceCreated', [self::A . 'owner'], 1]], 'route', (string) $route['id']);
        self::assertSame(200, $this->api('PUT', '/events/routes/' . $route['id'], $token, ['name' => 'Loop 2'])->getStatusCode());
        $this->assertEvents([['ResourceUpdated', [self::A . 'owner'], 2]], 'route', (string) $route['id']);
    }

    /**
     * @param list<array{0: string, 1: list<string>, 2: ?int}> $expected event, topics, version
     *
     * @return list<LiveChange>
     */
    private function assertEvents(array $expected, string $type, string $resourceId): array
    {
        $sent = $this->live();
        $actual = array_map(static fn (LiveChange $c): array => [$c->envelope['event'], $c->topics, $c->envelope['version']], $sent);
        $sort = static function (array $rows): array {
            usort($rows, static fn (array $a, array $b): int => strcmp($a[0], $b[0]));

            return $rows;
        };
        self::assertSame($sort($expected), $sort($actual));
        foreach ($sent as $change) {
            self::assertSame($type, $change->envelope['resourceType']);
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
