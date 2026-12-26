<?php

declare(strict_types=1);

namespace App\Tests\Functional;

use MyDashboard\Shared\Testing\OpenApiContractAssertions;
use Nelmio\ApiDocBundle\ApiDocGenerator;
use Symfony\Component\Routing\RouterInterface;

/** W4: problem+json (K2), request DTOs, pagination (K3) and the OpenAPI contract of events-service. */
final class ApiContractTest extends EventsWebTestCase
{
    use OpenApiContractAssertions;

    public function testMissingAndInvalidFieldsAre422(): void
    {
        $token = $this->token();

        $missing = $this->api('POST', '/events', $token, ['title' => 'No start']);
        self::assertSame(422, $missing->getStatusCode());
        self::assertSame('application/problem+json', $missing->headers->get('Content-Type'));
        self::assertSame('startAt', $this->json($missing)['violations'][0]['propertyPath']);

        $badDate = $this->api('POST', '/events', $token, ['title' => 'Bad', 'startAt' => 'not a date']);
        self::assertSame(422, $badDate->getStatusCode());
        self::assertSame('startAt', $this->json($badDate)['violations'][0]['propertyPath']);

        $badLocation = $this->api('POST', '/events', $token, ['title' => 'Loc', 'startAt' => '2026-12-31T10:00:00+00:00', 'location' => ['lat' => 'north']]);
        self::assertSame(422, $badLocation->getStatusCode());
        self::assertSame('location.lat', $this->json($badLocation)['violations'][0]['propertyPath']);

        $point = $this->api('POST', '/events/points', $token, ['name' => 'P', 'lat' => 120, 'lon' => 10]);
        self::assertSame(422, $point->getStatusCode());
        self::assertSame('lat', $this->json($point)['violations'][0]['propertyPath']);

        $route = $this->api('POST', '/events/routes', $token, ['name' => '']);
        self::assertSame(422, $route->getStatusCode());
        self::assertSame('name', $this->json($route)['violations'][0]['propertyPath']);

        $wrongType = $this->api('POST', '/events/routes', $token, ['name' => 'R', 'durationMinutes' => 'long']);
        self::assertSame(422, $wrongType->getStatusCode());
        self::assertSame('durationMinutes', $this->json($wrongType)['violations'][0]['propertyPath']);
    }

    public function testIntegerCoordinatesAndPartialUpdatesAreAccepted(): void
    {
        $token = $this->token();

        $created = $this->api('POST', '/events/points', $token, ['name' => 'P', 'lat' => 52, 'lon' => 21.5]);
        self::assertSame(201, $created->getStatusCode(), (string) $created->getContent());
        $point = $this->json($created);

        $updated = $this->json($this->api('PATCH', '/events/points/' . $point['id'], $token, ['description' => 'Center']));
        self::assertSame('P', $updated['name']);
        self::assertEqualsWithDelta(52.0, $updated['lat'], 0.0001);
        self::assertSame('Center', $updated['description']);
    }

    public function testListsArePlainWithoutPageAndEnvelopesWithPage(): void
    {
        $token = $this->token();
        foreach (['A', 'B', 'C'] as $name) {
            $this->api('POST', '/events', $token, ['title' => $name, 'startAt' => '2099-01-01T10:00:00+00:00']);
            $this->api('POST', '/events/points', $token, ['name' => $name, 'lat' => 1, 'lon' => 1]);
            $this->api('POST', '/events/routes', $token, ['name' => $name, 'geoJson' => ['type' => 'FeatureCollection', 'features' => []]]);
        }

        foreach (['/events', '/events/upcoming', '/events/points', '/events/routes'] as $uri) {
            $plain = $this->json($this->api('GET', $uri, $token));
            self::assertTrue(array_is_list($plain), $uri);
            self::assertCount(3, $plain, $uri);

            $page = $this->json($this->api('GET', $uri . '?page=1&perPage=2', $token));
            self::assertCount(2, $page['items'], $uri);
            self::assertSame(['page' => 1, 'perPage' => 2, 'total' => 3, 'totalPages' => 2], $page['pagination']);
        }
    }

    public function testErrorsAreProblemJson(): void
    {
        $this->client->request('GET', '/events');
        self::assertSame(401, $this->client->getResponse()->getStatusCode());
        self::assertSame('application/problem+json', $this->client->getResponse()->headers->get('Content-Type'));

        $notFound = $this->api('GET', '/events/999999', $this->token());
        self::assertSame(404, $notFound->getStatusCode());
        self::assertSame('application/problem+json', $notFound->headers->get('Content-Type'));
    }

    public function testOpenApiDocumentsEveryRouteAndMatchesSerializers(): void
    {
        /** @var ApiDocGenerator $generator */
        $generator = static::getContainer()->get('nelmio_api_doc.generator.default');
        /** @var array<string, mixed> $spec */
        $spec = json_decode($generator->generate()->toJson(), true, 512, JSON_THROW_ON_ERROR);

        $routes = [];
        foreach (static::getContainer()->get(RouterInterface::class)->getRouteCollection() as $route) {
            $path = $route->getPath();
            if (!preg_match('#^/events(/|$)#', $path) || preg_match('#^/events/docs(\.json)?$#', $path) === 1) {
                continue;
            }
            foreach ($route->getMethods() as $method) {
                $routes[] = $method . ' ' . $path;
            }
        }
        self::assertOpenApiContract($spec, $routes);

        $token = $this->token();
        self::assertMatchesSchema($spec, 'EventView', $this->json($this->api('POST', '/events', $token, ['title' => 'E', 'startAt' => '2099-01-01T10:00:00+00:00'])));
        self::assertMatchesSchema($spec, 'MapPointView', $this->json($this->api('POST', '/events/points', $token, ['name' => 'P', 'lat' => 1, 'lon' => 1])));
        self::assertMatchesSchema($spec, 'RouteView', $this->json($this->api('POST', '/events/routes', $token, ['name' => 'R'])));
    }
}
