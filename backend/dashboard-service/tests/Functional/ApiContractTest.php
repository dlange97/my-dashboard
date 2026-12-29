<?php

declare(strict_types=1);

namespace App\Tests\Functional;

use MyDashboard\Shared\Testing\OpenApiContractAssertions;
use Nelmio\ApiDocBundle\ApiDocGenerator;
use Symfony\Component\Routing\RouterInterface;

/**
 * W4: problem+json (K2), request DTOs (422 instead of 500/TypeError), pagination (K3),
 * product edit (backlog F2) and the OpenAPI contract.
 */
final class ApiContractTest extends DashboardWebTestCase
{
    use OpenApiContractAssertions;

    public function testMissingRequiredFieldIs422WithViolations(): void
    {
        $token = $this->token();

        foreach (['/dashboard/notes' => 'title', '/dashboard/todos' => 'text', '/dashboard/shopping-lists' => 'name'] as $uri => $field) {
            $response = $this->api('POST', $uri, $token, []);
            self::assertSame(422, $response->getStatusCode(), $uri);
            self::assertSame('application/problem+json', $response->headers->get('Content-Type'));
            $body = $this->json($response);
            self::assertSame('Validation failed', $body['title']);
            self::assertSame($field, $body['violations'][0]['propertyPath']);
            self::assertSame($body['detail'], $body['error']);
            self::assertNotEmpty($body['requestId']);
        }
    }

    public function testWrongTypeIs422AndMalformedJsonIs400(): void
    {
        $token = $this->token();

        $wrongType = $this->api('POST', '/dashboard/notes', $token, ['title' => ['nested']]);
        self::assertSame(422, $wrongType->getStatusCode());
        self::assertSame('title', $this->json($wrongType)['violations'][0]['propertyPath']);

        $nested = $this->api('POST', '/dashboard/shopping-lists', $token, ['name' => 'L', 'products' => [['qty' => 2]]]);
        self::assertSame(422, $nested->getStatusCode());
        self::assertSame('products[0].name', $this->json($nested)['violations'][0]['propertyPath']);

        $this->client->request('POST', '/dashboard/notes', server: [
            'HTTP_AUTHORIZATION' => 'Bearer ' . $token,
            'HTTP_X_INSTANCE_ID' => self::INSTANCE_A,
            'CONTENT_TYPE' => 'application/json',
        ], content: '{"title":');
        self::assertSame(400, $this->client->getResponse()->getStatusCode());
        self::assertSame('application/problem+json', $this->client->getResponse()->headers->get('Content-Type'));
    }

    public function testErrorsAreProblemJson(): void
    {
        $this->client->request('GET', '/dashboard/notes');
        self::assertSame(401, $this->client->getResponse()->getStatusCode());
        self::assertSame('application/problem+json', $this->client->getResponse()->headers->get('Content-Type'));

        $notFound = $this->api('PATCH', '/dashboard/notes/999999', $this->token(), ['title' => 'x']);
        self::assertSame(404, $notFound->getStatusCode());
        self::assertSame(404, $this->json($notFound)['status']);

        $forbidden = $this->api('GET', '/dashboard/notes', $this->token('u', ['dashboard.view']));
        self::assertSame(403, $forbidden->getStatusCode());
        self::assertSame('application/problem+json', $forbidden->headers->get('Content-Type'));
    }

    public function testPatchKeepsFieldsThatWereNotSent(): void
    {
        $token = $this->token();
        $note = $this->json($this->api('POST', '/dashboard/notes', $token, ['title' => 'Keep', 'content' => '<p>body</p>', 'color' => '#AABBCC']));

        $updated = $this->json($this->api('PATCH', '/dashboard/notes/' . $note['id'], $token, ['title' => 'Renamed']));
        self::assertSame('Renamed', $updated['title']);
        self::assertSame('<p>body</p>', $updated['content']);
        self::assertSame('#aabbcc', $updated['color']);

        $blank = $this->api('PATCH', '/dashboard/notes/' . $note['id'], $token, ['title' => '']);
        self::assertSame(422, $blank->getStatusCode());
    }

    public function testListsArePlainArraysWithoutPageAndEnvelopesWithPage(): void
    {
        $token = $this->token();
        foreach (['A', 'B', 'C'] as $title) {
            $this->api('POST', '/dashboard/notes', $token, ['title' => $title]);
            $this->api('POST', '/dashboard/todos', $token, ['text' => $title]);
            $this->api('POST', '/dashboard/shopping-lists', $token, ['name' => $title]);
        }

        foreach (['/dashboard/notes', '/dashboard/todos', '/dashboard/shopping-lists'] as $uri) {
            $plain = $this->json($this->api('GET', $uri, $token));
            self::assertTrue(array_is_list($plain), $uri);
            self::assertCount(3, $plain);

            $page = $this->json($this->api('GET', $uri . '?page=2&perPage=2', $token));
            self::assertCount(1, $page['items'], $uri);
            self::assertSame(['page' => 2, 'perPage' => 2, 'total' => 3, 'totalPages' => 2], $page['pagination']);
        }

        $clamped = $this->json($this->api('GET', '/dashboard/notes?page=1&perPage=1000', $token));
        self::assertSame(100, $clamped['pagination']['perPage']);
    }

    public function testEditSingleProduct(): void
    {
        $list = $this->createList('owner');
        $uri  = sprintf('/dashboard/shopping-lists/%d/products/%d', $list['id'], $list['products'][0]['id']);

        $updated = $this->api('PATCH', $uri, $this->token('owner'), ['name' => 'Oat milk', 'qty' => 3, 'category' => 'dairy']);
        self::assertSame(200, $updated->getStatusCode(), (string) $updated->getContent());
        $product = $this->json($updated);
        self::assertSame('Oat milk', $product['name']);
        self::assertSame(3, $product['qty']);
        self::assertSame('dairy', $product['category']);
        self::assertSame($list['products'][0]['bought'], $product['bought']);

        self::assertSame(422, $this->api('PATCH', $uri, $this->token('owner'), ['name' => ''])->getStatusCode());
        self::assertSame(422, $this->api('PATCH', $uri, $this->token('owner'), ['qty' => 0])->getStatusCode());
        self::assertSame(403, $this->api('PATCH', $uri, $this->token('owner', ['dashboard.view', 'shopping.view']), ['name' => 'x'])->getStatusCode());
        self::assertSame(403, $this->api('PATCH', $uri, $this->token('stranger'), ['name' => 'x'])->getStatusCode());
        self::assertSame(404, $this->api('PATCH', sprintf('/dashboard/shopping-lists/%d/products/999999', $list['id']), $this->token('owner'), ['name' => 'x'])->getStatusCode());
    }

    public function testOpenApiDocumentsEveryRouteAndMatchesSerializers(): void
    {
        $spec = $this->spec();

        $routes = [];
        foreach (static::getContainer()->get(RouterInterface::class)->getRouteCollection() as $route) {
            $path = $route->getPath();
            if (!str_starts_with($path, '/dashboard/') || preg_match('#^/dashboard/docs(\.json)?$#', $path) === 1) {
                continue;
            }
            foreach ($route->getMethods() as $method) {
                $routes[] = $method . ' ' . $path;
            }
        }
        self::assertOpenApiContract($spec, $routes);

        $token = $this->token();
        $list = $this->createList('user-a');
        self::assertMatchesSchema($spec, 'ShoppingListView', $list);
        self::assertMatchesSchema($spec, 'ProductView', $list['products'][0]);
        self::assertMatchesSchema($spec, 'NoteView', $this->json($this->api('POST', '/dashboard/notes', $token, ['title' => 'N'])));
        self::assertMatchesSchema($spec, 'TodoView', $this->json($this->api('POST', '/dashboard/todos', $token, ['text' => 'T'])));
    }

    /** @return array<string, mixed> */
    private function spec(): array
    {
        /** @var ApiDocGenerator $generator */
        $generator = static::getContainer()->get('nelmio_api_doc.generator.default');

        /** @var array<string, mixed> $spec */
        $spec = json_decode($generator->generate()->toJson(), true, 512, JSON_THROW_ON_ERROR);

        return $spec;
    }
}
