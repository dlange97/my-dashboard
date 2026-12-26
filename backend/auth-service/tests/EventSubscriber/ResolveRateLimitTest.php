<?php

declare(strict_types=1);

namespace App\Tests\EventSubscriber;

use App\EventSubscriber\RateLimitSubscriber;
use Doctrine\DBAL\Connection;
use PHPUnit\Framework\TestCase;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Event\RequestEvent;
use Symfony\Component\HttpKernel\HttpKernelInterface;
use Symfony\Component\RateLimiter\RateLimiterFactory;
use Symfony\Component\RateLimiter\Storage\InMemoryStorage;

/** SEC-05: the public instance lookup runs under the sensitive limiter (it used to bypass every limiter). */
final class ResolveRateLimitTest extends TestCase
{
    public function testResolveIsLimitedWhileHealthIsNot(): void
    {
        $subscriber = new RateLimitSubscriber(
            $this->factory('api', 1000),
            $this->factory('sensitive', 3),
            $this->createMock(Connection::class),
        );

        $statuses = [];
        for ($i = 0; $i < 5; $i++) {
            $statuses[] = $this->dispatch($subscriber, '/auth/instances/resolve');
        }
        self::assertSame([null, null, null, 429, 429], $statuses);

        for ($i = 0; $i < 10; $i++) {
            self::assertNull($this->dispatch($subscriber, '/auth/health'));
        }
    }

    /** SR-C21: the share target check is exempt only through the internal gateway listener. */
    public function testShareTargetCheckIsExemptOnlyThroughTheInternalGateway(): void
    {
        $subscriber = new RateLimitSubscriber(
            $this->factory('api', 2),
            $this->factory('sensitive', 2),
            $this->createMock(Connection::class),
        );
        $internal = [RateLimitSubscriber::INTERNAL_GATEWAY_PARAM => '1'];

        for ($i = 0; $i < 5; $i++) {
            self::assertNull($this->dispatch($subscriber, '/auth/users/exists/user-b', $internal));
        }
        // Other paths through the internal listener, and the same path from outside, are limited as usual.
        self::assertNull($this->dispatch($subscriber, '/auth/users', $internal));
        self::assertNull($this->dispatch($subscriber, '/auth/users/exists/user-b'));
        self::assertSame(429, $this->dispatch($subscriber, '/auth/users/exists/user-b'));
        self::assertSame(429, $this->dispatch($subscriber, '/auth/users/exists/user-b', [RateLimitSubscriber::INTERNAL_GATEWAY_PARAM => 'yes']));
        self::assertSame(429, $this->dispatch($subscriber, '/auth/users/exists/user-b', ['HTTP_MYDASHBOARD_INTERNAL_GATEWAY' => '1']));
    }

    /** @param array<string, string> $server */
    private function dispatch(RateLimitSubscriber $subscriber, string $path, array $server = []): ?int
    {
        $request = Request::create($path . '?subdomain=acme', server: ['REMOTE_ADDR' => '203.0.113.7'] + $server);
        $event = new RequestEvent($this->createMock(HttpKernelInterface::class), $request, HttpKernelInterface::MAIN_REQUEST);
        $subscriber->onKernelRequest($event);

        return $event->getResponse()?->getStatusCode();
    }

    private function factory(string $id, int $limit): RateLimiterFactory
    {
        return new RateLimiterFactory(['id' => $id, 'policy' => 'sliding_window', 'limit' => $limit, 'interval' => '1 minute'], new InMemoryStorage());
    }
}
