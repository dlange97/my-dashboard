<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Tests\EventSubscriber;

use MyDashboard\Shared\EventSubscriber\NoStoreResponseSubscriber;
use PHPUnit\Framework\TestCase;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Event\ResponseEvent;
use Symfony\Component\HttpKernel\HttpKernelInterface;
use Symfony\Component\HttpKernel\KernelEvents;

final class NoStoreResponseSubscriberTest extends TestCase
{
    private function dispatch(Response $response, int $type = HttpKernelInterface::MAIN_REQUEST): Response
    {
        $event = new ResponseEvent($this->createMock(HttpKernelInterface::class), new Request(), $type, $response);
        (new NoStoreResponseSubscriber())->onKernelResponse($event);

        return $event->getResponse();
    }

    public function testRunsLateOnKernelResponse(): void
    {
        self::assertSame([KernelEvents::RESPONSE => ['onKernelResponse', -2048]], NoStoreResponseSubscriber::getSubscribedEvents());
    }

    public function testDataAndErrorResponsesAreNoStore(): void
    {
        foreach ([new JsonResponse(['a' => 1]), new JsonResponse(['error' => 'x'], 403), new Response('', 500)] as $response) {
            $result = $this->dispatch($response);
            self::assertTrue($result->headers->hasCacheControlDirective('no-store'));
            self::assertTrue($result->headers->hasCacheControlDirective('private'));
            self::assertFalse($result->headers->hasCacheControlDirective('public'));
            self::assertSame('no-cache', $result->headers->get('Pragma'));
        }
    }

    public function testControllerCacheHeadersOtherThanPublicAreReplaced(): void
    {
        $response = new JsonResponse([]);
        $response->headers->set('Cache-Control', 'private, max-age=600');

        $result = $this->dispatch($response);

        self::assertTrue($result->headers->hasCacheControlDirective('no-store'));
        self::assertFalse($result->headers->hasCacheControlDirective('max-age'));
    }

    public function testExplicitlyPublicResponseIsLeftAlone(): void
    {
        $response = new JsonResponse([]);
        $response->setPublic();
        $response->setMaxAge(300);

        $result = $this->dispatch($response);

        self::assertTrue($result->headers->hasCacheControlDirective('public'));
        self::assertSame('300', (string) $result->headers->getCacheControlDirective('max-age'));
        self::assertNull($result->headers->get('Pragma'));
    }

    public function testSubRequestsAreIgnored(): void
    {
        $result = $this->dispatch(new JsonResponse([]), HttpKernelInterface::SUB_REQUEST);

        self::assertFalse($result->headers->hasCacheControlDirective('no-store'));
    }
}
