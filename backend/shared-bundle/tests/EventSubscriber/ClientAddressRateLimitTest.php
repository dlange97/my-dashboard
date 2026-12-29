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

/**
 * SEC-08 / W7A-01: the limiter key is Request::getClientIp(). The gateway (docker/nginx) hands PHP the real client
 * address as REMOTE_ADDR and overwrites X-Forwarded-For with it, and no trusted proxy is configured, so:
 *  - different clients (REMOTE_ADDR) never share a bucket;
 *  - a client cannot get a fresh bucket (or fill someone else's) with a forged X-Forwarded-For / Forwarded header.
 */
final class ClientAddressRateLimitTest extends TestCase
{
    protected function setUp(): void
    {
        Request::setTrustedProxies([], Request::HEADER_X_FORWARDED_FOR | Request::HEADER_FORWARDED);
    }

    protected function tearDown(): void
    {
        Request::setTrustedProxies([], -1);
    }

    public function testDifferentClientsGetSeparateBuckets(): void
    {
        $subscriber = $this->subscriber();

        self::assertFalse($this->dispatch($subscriber, '203.0.113.10')->hasResponse());
        self::assertFalse($this->dispatch($subscriber, '203.0.113.11')->hasResponse(), 'a second client must not be limited by the first');
        self::assertTrue($this->dispatch($subscriber, '203.0.113.10')->hasResponse(), 'the first client is over its own limit');
    }

    public function testForgedForwardingHeadersDoNotChangeTheBucket(): void
    {
        $subscriber = $this->subscriber();
        $client = '203.0.113.20';

        self::assertFalse($this->dispatch($subscriber, $client)->hasResponse());

        foreach (['198.51.100.1', '198.51.100.2, 198.51.100.3', '203.0.113.99'] as $forged) {
            $event = $this->dispatch($subscriber, $client, ['HTTP_X_FORWARDED_FOR' => $forged, 'HTTP_FORWARDED' => 'for=' . $forged]);
            self::assertTrue($event->hasResponse(), 'forged X-Forwarded-For "' . $forged . '" must not yield a fresh bucket');
        }
    }

    public function testForgedHeaderCannotFillAnotherClientsBucket(): void
    {
        $subscriber = $this->subscriber();
        $victim = '203.0.113.30';

        // Attacker (own address) claims to be the victim in every forwarding header.
        for ($i = 0; $i < 3; ++$i) {
            $this->dispatch($subscriber, '203.0.113.31', ['HTTP_X_FORWARDED_FOR' => $victim, 'HTTP_FORWARDED' => 'for=' . $victim]);
        }

        self::assertFalse($this->dispatch($subscriber, $victim)->hasResponse(), 'the victim still has a full bucket');
    }

    private function subscriber(): RateLimitSubscriber
    {
        $limiter = new RateLimiterFactory(['id' => 'api', 'policy' => 'fixed_window', 'limit' => 1, 'interval' => '1 hour'], new InMemoryStorage());

        return new class ($limiter, $limiter, $this->createMock(Connection::class)) extends RateLimitSubscriber {
        };
    }

    /** @param array<string, string> $server */
    private function dispatch(RateLimitSubscriber $subscriber, string $remoteAddr, array $server = []): RequestEvent
    {
        $request = Request::create('/svc/items', 'GET', [], [], [], ['REMOTE_ADDR' => $remoteAddr] + $server);
        $event = new RequestEvent($this->createMock(HttpKernelInterface::class), $request, HttpKernelInterface::MAIN_REQUEST);
        $subscriber->onKernelRequest($event);

        return $event;
    }
}
