<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Tests\EventSubscriber;

use Doctrine\DBAL\Connection;
use MyDashboard\Shared\EventSubscriber\RateLimitSubscriber;
use PHPUnit\Framework\TestCase;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Event\RequestEvent;
use Symfony\Component\HttpKernel\HttpKernelInterface;
use Symfony\Component\RateLimiter\RateLimiterFactory;
use Symfony\Component\RateLimiter\Storage\InMemoryStorage;

final class RateLimitSubscriberTest extends TestCase
{
    public function testBlockedRequestGetsProblemJsonWithStableCode(): void
    {
        $limiter = new RateLimiterFactory(['id' => 'api', 'policy' => 'sliding_window', 'limit' => 1, 'interval' => '1 minute'], new InMemoryStorage());
        $connection = $this->createMock(Connection::class);
        $connection->expects(self::once())->method('insert')->with('rate_limit_log');

        $subscriber = new class ($limiter, $limiter, $connection) extends RateLimitSubscriber {
            protected array $bypassPaths = ['/svc/health'];
        };

        self::assertFalse($this->dispatch($subscriber, '/svc/items')->hasResponse());
        self::assertFalse($this->dispatch($subscriber, '/svc/health')->hasResponse());

        $response = $this->dispatch($subscriber, '/svc/items')->getResponse();
        self::assertNotNull($response);
        self::assertSame(429, $response->getStatusCode());
        self::assertSame('application/problem+json', $response->headers->get('Content-Type'));
        self::assertNotNull($response->headers->get('Retry-After'));

        $body = json_decode((string) $response->getContent(), true);
        self::assertSame(RateLimitSubscriber::CODE_RATE_LIMITED, $body['code']);
        self::assertSame(429, $body['status']);
        self::assertSame('Too many requests', $body['error']);
        self::assertIsInt($body['retryAfter']);
    }

    /** SEC-12: a header longer than the varchar(36) column must not hide the blocked request. */
    public function testBlockedRequestIsLoggedWithSanitizedInstanceId(): void
    {
        $limiter = new RateLimiterFactory(['id' => 'api', 'policy' => 'sliding_window', 'limit' => 1, 'interval' => '1 minute'], new InMemoryStorage());
        $logged = [];
        $connection = $this->createMock(Connection::class);
        $connection->method('insert')->willReturnCallback(static function (string $table, array $row) use (&$logged): int {
            $logged[] = $row;

            return 1;
        });
        $subscriber = new class ($limiter, $limiter, $connection) extends RateLimitSubscriber {
        };

        $uuid = '0f1e2d3c-4b5a-4968-8776-655443322110';
        foreach ([str_repeat('A', 500), "evil\r\nheader", $uuid, null] as $header) {
            $limiter->create('10.0.0.1')->reset();
            $this->dispatchWithHeader($subscriber, $header);
            $this->dispatchWithHeader($subscriber, $header);
        }

        self::assertCount(4, $logged);
        self::assertSame([null, null, $uuid, null], array_column($logged, 'instance_id'));
        foreach ($logged as $row) {
            self::assertLessThanOrEqual(36, strlen((string) $row['instance_id']));
        }
    }

    /** @return iterable<string, array{?string, ?string}> */
    public static function instanceIds(): iterable
    {
        yield 'uuid' => ['0F1E2D3C-4B5A-4968-8776-655443322110', '0f1e2d3c-4b5a-4968-8776-655443322110'];
        yield 'too long' => [str_repeat('a', 37), null];
        yield 'not uuid' => ['dev', null];
        yield 'null' => [null, null];
    }

    #[\PHPUnit\Framework\Attributes\DataProvider('instanceIds')]
    public function testSanitizeInstanceId(?string $input, ?string $expected): void
    {
        self::assertSame($expected, RateLimitSubscriber::sanitizeInstanceId($input));
    }

    private function dispatchWithHeader(RateLimitSubscriber $subscriber, ?string $header): void
    {
        $request = Request::create('/svc/items', server: ['REMOTE_ADDR' => '10.0.0.1']);
        if ($header !== null) {
            $request->headers->set('X-Instance-Id', $header);
        }
        $subscriber->onKernelRequest(new RequestEvent($this->createMock(HttpKernelInterface::class), $request, HttpKernelInterface::MAIN_REQUEST));
    }

    private function dispatch(RateLimitSubscriber $subscriber, string $path): RequestEvent
    {
        $event = new RequestEvent($this->createMock(HttpKernelInterface::class), Request::create($path), HttpKernelInterface::MAIN_REQUEST);
        $subscriber->onKernelRequest($event);

        return $event;
    }
}
