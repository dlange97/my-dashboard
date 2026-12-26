<?php

declare(strict_types=1);

namespace App\Tests\Functional;

use MyDashboard\Shared\Testing\OpenApiContractAssertions;
use Nelmio\ApiDocBundle\ApiDocGenerator;
use Symfony\Component\Routing\RouterInterface;

/** W4: problem+json (K2), request DTOs and the OpenAPI contract of notification-service. */
final class ApiContractTest extends NotificationWebTestCase
{
    use OpenApiContractAssertions;

    public function testTemplateUpdateAcceptsChannelsAndLegacyFieldsAndValidatesTypes(): void
    {
        $token = $this->token();

        $channels = $this->api('PUT', '/notification/settings/templates/resource-shared-note', $token, [
            'channels' => ['inbox' => ['title' => 'Shared: {{resourceName}}'], 'push' => ['enabled' => false]],
        ]);
        self::assertSame(200, $channels->getStatusCode(), (string) $channels->getContent());
        $body = $this->json($channels);
        self::assertSame('Shared: {{resourceName}}', $body['channels']['inbox']['title']);
        self::assertFalse($body['channels']['push']['enabled']);

        $legacy = $this->json($this->api('PUT', '/notification/settings/templates/resource-shared-note', $token, ['emailTitle' => 'Legacy']));
        self::assertSame('Legacy', $legacy['channels']['email']['title']);
        self::assertSame('Shared: {{resourceName}}', $legacy['channels']['inbox']['title']);

        $wrongType = $this->api('PUT', '/notification/settings/templates/resource-shared-note', $token, ['channels' => ['inbox' => ['enabled' => 'maybe']]]);
        self::assertSame(422, $wrongType->getStatusCode());
        self::assertSame('channels.inbox.enabled', $this->json($wrongType)['violations'][0]['propertyPath']);

        $unknown = $this->api('GET', '/notification/settings/templates/does-not-exist', $token);
        self::assertSame(404, $unknown->getStatusCode());
        self::assertSame('application/problem+json', $unknown->headers->get('Content-Type'));
        self::assertSame(404, $this->api('PUT', '/notification/settings/templates/does-not-exist', $token, [])->getStatusCode());
    }

    public function testInboxCrudWithDtos(): void
    {
        $token = $this->token('user-a');

        $created = $this->api('POST', '/notification/inbox', $token, ['title' => 'Hello', 'payload' => ['a' => 1]]);
        self::assertSame(201, $created->getStatusCode(), (string) $created->getContent());
        $id = $this->json($created)['id'];

        $updated = $this->json($this->api('PUT', '/notification/inbox/' . $id, $token, ['body' => 'Changed', 'title' => null]));
        self::assertSame('Hello', $updated['title']);
        self::assertSame('Changed', $updated['body']);

        self::assertSame(422, $this->api('POST', '/notification/inbox', $token, ['recipientEmail' => 'not-an-email'])->getStatusCode());
        self::assertSame(403, $this->api('PUT', '/notification/inbox/' . $id, $this->token('user-b'), ['body' => 'x'])->getStatusCode());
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
            if (!str_starts_with($path, '/notification/') || preg_match('#^/notification/docs(\.json)?$#', $path) === 1) {
                continue;
            }
            foreach ($route->getMethods() as $method) {
                $routes[] = $method . ' ' . $path;
            }
        }
        self::assertOpenApiContract($spec, $routes);

        $token = $this->token();
        self::assertMatchesSchema($spec, 'InboxNotificationView', $this->json($this->api('POST', '/notification/inbox', $token, [])));
        self::assertMatchesSchema($spec, 'TemplateView', $this->json($this->api('GET', '/notification/settings/templates/resource-shared-note', $token)));
    }
}
