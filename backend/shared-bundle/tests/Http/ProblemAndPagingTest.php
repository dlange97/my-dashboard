<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Tests\Http;

use MyDashboard\Shared\Http\InputPayloadTrait;
use MyDashboard\Shared\Http\PageRequest;
use MyDashboard\Shared\Http\ProblemJsonResponse;
use PHPUnit\Framework\TestCase;
use Symfony\Component\HttpFoundation\Request;

final class ProblemAndPagingTest extends TestCase
{
    public function testSingleViolationResponse(): void
    {
        $response = ProblemJsonResponse::violation('subdomain', 'Invalid format.');
        $body = json_decode((string) $response->getContent(), true);

        self::assertSame(422, $response->getStatusCode());
        self::assertSame([['propertyPath' => 'subdomain', 'message' => 'Invalid format.']], $body['violations']);
        self::assertSame('subdomain: Invalid format.', $body['error']);
    }

    public function testListWithoutPageIsPlainArray(): void
    {
        $result = PageRequest::listOrPage(new Request(), [1, 2, 3], static fn(int $i): int => $i * 10);

        self::assertSame([10, 20, 30], $result);
    }

    public function testListWithPageIsEnvelope(): void
    {
        $request = new Request(['page' => '2', 'perPage' => '2']);
        $result = PageRequest::listOrPage($request, [1, 2, 3, 4, 5]);

        self::assertSame([
            'items' => [3, 4],
            'pagination' => ['page' => 2, 'perPage' => 2, 'total' => 5, 'totalPages' => 3],
        ], $result);
    }

    public function testPerPageIsClampedTo100(): void
    {
        $page = PageRequest::fromQuery(new Request(['page' => '0', 'perPage' => '500']));

        self::assertNotNull($page);
        self::assertSame(1, $page->page);
        self::assertSame(100, $page->perPage);
        self::assertNull(PageRequest::fromQuery(new Request(['perPage' => '5'])));
    }

    public function testInputPayloadTracksProvidedFields(): void
    {
        $nested = new class {
            use InputPayloadTrait;

            public string $name;
        };
        $nested->name = 'milk';

        $dto = new class {
            use InputPayloadTrait;

            public ?string $title;
            public ?string $color;
            /** @var list<object> */
            public array $items;
        };
        $dto->color = null;
        $dto->items = [$nested];

        self::assertFalse($dto->provided('title'));
        self::assertTrue($dto->provided('color'));
        self::assertFalse($dto->provided('unknown'));
        self::assertSame(['color' => null, 'items' => [['name' => 'milk']]], $dto->toArray());
    }
}
