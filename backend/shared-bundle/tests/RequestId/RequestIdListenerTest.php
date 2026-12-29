<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Tests\RequestId;

use MyDashboard\Shared\Http\ProblemJsonResponse;
use MyDashboard\Shared\RequestId\RequestIdListener;
use MyDashboard\Shared\RequestId\RequestIdStorage;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Event\RequestEvent;
use Symfony\Component\HttpKernel\Event\ResponseEvent;
use Symfony\Component\HttpKernel\HttpKernelInterface;
use Symfony\Component\Uid\Uuid;

final class RequestIdListenerTest extends TestCase
{
    public function testUsesValidIncomingHeaderAndEchoesItInTheResponse(): void
    {
        $storage = new RequestIdStorage();
        $listener = new RequestIdListener($storage);
        $request = Request::create('/dashboard/notes');
        $request->headers->set('X-Request-Id', '0f8e5c0e9d1b4a7f8c2d3e4f5a6b7c8d');

        $listener->onKernelRequest($this->requestEvent($request));
        $response = new Response();
        $listener->onKernelResponse($this->responseEvent($request, $response));

        self::assertSame('0f8e5c0e9d1b4a7f8c2d3e4f5a6b7c8d', $storage->get());
        self::assertSame('0f8e5c0e9d1b4a7f8c2d3e4f5a6b7c8d', $request->attributes->get('request_id'));
        self::assertSame('0f8e5c0e9d1b4a7f8c2d3e4f5a6b7c8d', $response->headers->get('X-Request-Id'));
    }

    public function testAddsRequestIdToProblemJsonBodiesOnly(): void
    {
        $storage = new RequestIdStorage();
        $listener = new RequestIdListener($storage);
        $request = Request::create('/dashboard/notes');
        $request->headers->set('X-Request-Id', 'abcdef0123456789');
        $listener->onKernelRequest($this->requestEvent($request));

        $problem = new ProblemJsonResponse(404, 'Not found.');
        $listener->onKernelResponse($this->responseEvent($request, $problem));
        $plain = new JsonResponse(['id' => 1]);
        $listener->onKernelResponse($this->responseEvent($request, $plain));

        self::assertSame('abcdef0123456789', json_decode((string) $problem->getContent(), true)['requestId']);
        self::assertSame(['id' => 1], json_decode((string) $plain->getContent(), true));
    }

    public function testGeneratesUuidWhenHeaderIsMissing(): void
    {
        $storage = new RequestIdStorage();
        $listener = new RequestIdListener($storage);

        $listener->onKernelRequest($this->requestEvent(Request::create('/x')));

        self::assertTrue(Uuid::isValid((string) $storage->get()));
    }

    /** @return iterable<string, array{string}> */
    public static function invalidIds(): iterable
    {
        yield 'too short' => ['abc'];
        yield 'log injection' => ["abcdefgh\nlevel=critical"];
        yield 'spaces' => ['abc def ghi'];
        yield 'too long' => [str_repeat('a', 129)];
    }

    #[DataProvider('invalidIds')]
    public function testReplacesInvalidIncomingHeader(string $invalid): void
    {
        $storage = new RequestIdStorage();
        $request = Request::create('/x');
        $request->headers->set('X-Request-Id', $invalid);

        (new RequestIdListener($storage))->onKernelRequest($this->requestEvent($request));

        self::assertNotSame($invalid, $storage->get());
        self::assertTrue(Uuid::isValid((string) $storage->get()));
    }

    public function testIgnoresSubRequests(): void
    {
        $storage = new RequestIdStorage();
        $storage->set('main-request-id');
        $kernel = $this->createMock(HttpKernelInterface::class);
        $event = new RequestEvent($kernel, Request::create('/x'), HttpKernelInterface::SUB_REQUEST);

        (new RequestIdListener($storage))->onKernelRequest($event);

        self::assertSame('main-request-id', $storage->get());
    }

    private function requestEvent(Request $request): RequestEvent
    {
        return new RequestEvent($this->createMock(HttpKernelInterface::class), $request, HttpKernelInterface::MAIN_REQUEST);
    }

    private function responseEvent(Request $request, Response $response): ResponseEvent
    {
        return new ResponseEvent(
            $this->createMock(HttpKernelInterface::class),
            $request,
            HttpKernelInterface::MAIN_REQUEST,
            $response,
        );
    }
}
