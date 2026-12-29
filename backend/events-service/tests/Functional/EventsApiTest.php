<?php

declare(strict_types=1);

namespace App\Tests\Functional;

use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Component\Console\Tester\CommandTester;

/**
 * Events, map points and routes over HTTP, incl. K4 (instance verification and SQL filter).
 */
final class EventsApiTest extends EventsWebTestCase
{
    private function createEvent(string $owner = 'owner', string $instance = self::INSTANCE_A): int
    {
        $response = $this->api('POST', '/events', $this->token($owner, instances: [$instance]), [
            'title'       => 'Meetup',
            'description' => 'Monthly',
            'startAt'     => '2030-01-10T18:00:00+00:00',
            'endAt'       => '2030-01-10T20:00:00+00:00',
        ], $instance);
        self::assertSame(201, $response->getStatusCode(), (string) $response->getContent());

        return (int) $this->json($response)['id'];
    }

    /** An offset in the input must not be dropped: 12:30 in Warsaw (winter) is 11:30 UTC. */
    public function testStartAndEndWithAnOffsetAreStoredAsUtc(): void
    {
        $response = $this->api('POST', '/events', $this->token('owner'), [
            'title'   => 'Lunch',
            'startAt' => '2030-01-10T12:30:00+01:00',
            'endAt'   => '2030-01-10T13:30:00.000Z',
        ]);
        self::assertSame(201, $response->getStatusCode(), (string) $response->getContent());

        $stored = $this->json($this->api('GET', '/events/' . $this->json($response)['id'], $this->token('owner')));
        self::assertSame('2030-01-10T11:30:00+00:00', $stored['startAt']);
        self::assertSame('2030-01-10T13:30:00+00:00', $stored['endAt']);
    }

    public function testEventLifecycleAndSharing(): void
    {
        $owner = $this->token('owner');
        $guest = $this->token('guest');
        $id    = $this->createEvent();

        self::assertSame(200, $this->api('GET', '/events/' . $id, $owner)->getStatusCode());
        self::assertSame(403, $this->api('GET', '/events/' . $id, $guest)->getStatusCode());
        self::assertCount(1, $this->json($this->api('GET', '/events/upcoming', $owner)));

        $updated = $this->api('PATCH', '/events/' . $id, $owner, ['title' => 'Meetup #2']);
        self::assertSame('Meetup #2', $this->json($updated)['title']);
        self::assertSame(422, $this->api('POST', '/events', $owner, ['title' => 'no start'])->getStatusCode());

        self::assertSame(422, $this->api('POST', '/events/' . $id . '/share', $owner, [])->getStatusCode());
        self::assertSame(200, $this->api('POST', '/events/' . $id . '/share', $owner, ['userId' => 'guest'])->getStatusCode());
        self::assertSame(200, $this->api('GET', '/events/' . $id, $guest)->getStatusCode());
        self::assertCount(1, $this->json($this->api('GET', '/events', $guest)));
        self::assertSame(200, $this->api('DELETE', '/events/' . $id . '/share/guest', $owner)->getStatusCode());
        self::assertSame(403, $this->api('DELETE', '/events/' . $id, $guest)->getStatusCode());
        self::assertSame(204, $this->api('DELETE', '/events/' . $id, $owner)->getStatusCode());
    }

    public function testMapPointsAndRoutes(): void
    {
        $token   = $this->token('owner');
        $eventId = $this->createEvent();

        $point = $this->api('POST', '/events/points', $token, ['name' => 'Start', 'lat' => 52.23, 'lon' => 21.01]);
        self::assertSame(201, $point->getStatusCode(), (string) $point->getContent());
        $pointId = $this->json($point)['id'];
        self::assertSame('Finish', $this->json($this->api('PATCH', '/events/points/' . $pointId, $token, ['name' => 'Finish']))['name']);
        self::assertCount(1, $this->json($this->api('GET', '/events/points', $token)));

        $route = $this->api('POST', '/events/routes', $token, [
            'name'      => 'Loop',
            'eventId'   => $eventId,
            'geoJson'   => ['type' => 'LineString', 'coordinates' => [[21.0, 52.2], [21.1, 52.3]]],
            'waypoints' => [[52.2, 21.0], [52.3, 21.1]],
            'color'     => '#ff0000',
        ]);
        self::assertSame(201, $route->getStatusCode(), (string) $route->getContent());
        $routeId = $this->json($route)['id'];
        self::assertCount(1, $this->json($this->api('GET', '/events/routes/event/' . $eventId, $token)));
        self::assertSame(200, $this->api('PUT', '/events/routes/' . $routeId, $token, ['name' => 'Loop 2'])->getStatusCode());
        self::assertCount(1, $this->json($this->api('GET', '/events/routes', $token)));

        $viewer = $this->token('owner', ['map.view']);
        self::assertSame(403, $this->api('POST', '/events/routes', $viewer, ['name' => 'x'])->getStatusCode());
        self::assertSame(403, $this->api('GET', '/events', $viewer)->getStatusCode());

        self::assertSame(204, $this->api('DELETE', '/events/routes/' . $routeId, $token)->getStatusCode());
        self::assertSame(204, $this->api('DELETE', '/events/points/' . $pointId, $token)->getStatusCode());
    }

    public function testInstanceVerificationAndFilter(): void
    {
        $id    = $this->createEvent('owner', self::INSTANCE_A);
        $multi = $this->token('owner', instances: [self::INSTANCE_A, self::INSTANCE_B]);

        $foreign = $this->api('GET', '/events', $this->token('owner'), instanceId: self::INSTANCE_B);
        self::assertSame(403, $foreign->getStatusCode());
        self::assertSame('application/problem+json', $foreign->headers->get('Content-Type'));

        self::assertCount(1, $this->json($this->api('GET', '/events', $multi, instanceId: self::INSTANCE_A)));
        self::assertCount(0, $this->json($this->api('GET', '/events', $multi, instanceId: self::INSTANCE_B)));
        self::assertSame(404, $this->api('GET', '/events/' . $id, $multi, instanceId: self::INSTANCE_B)->getStatusCode());
        self::assertSame(401, $this->api('GET', '/events', $this->token(instances: null))->getStatusCode());
    }

    public function testBackfill(): void
    {
        $this->createEvent('owner');
        $connection = $this->em()->getConnection();
        $connection->executeStatement('UPDATE event SET instance_id = NULL');

        $file = sys_get_temp_dir() . '/map-' . bin2hex(random_bytes(4)) . '.json';
        file_put_contents($file, json_encode(['users' => ['owner' => self::INSTANCE_B]]));
        $tester = new CommandTester((new Application(static::$kernel))->find('app:backfill-instance-id'));

        self::assertSame(0, $tester->execute(['file' => $file]));
        unlink($file);
        self::assertSame([self::INSTANCE_B], $connection->fetchFirstColumn('SELECT instance_id FROM event'));

        file_put_contents($file, '{"users": {"owner": "bad id!"}}');
        self::assertSame(1, $tester->execute(['file' => $file]));
        unlink($file);
    }
}
