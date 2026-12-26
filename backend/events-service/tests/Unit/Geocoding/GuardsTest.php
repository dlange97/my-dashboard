<?php

declare(strict_types=1);

namespace App\Tests\Unit\Geocoding;

use App\Geocoding\Guard\CircuitBreaker;
use App\Geocoding\Guard\ConcurrencyLimiter;
use App\Geocoding\Guard\UpstreamTokenBucket;
use Monolog\Handler\TestHandler;
use Monolog\Logger;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Cache\Adapter\ArrayAdapter;
use Symfony\Component\Clock\MockClock;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Lock\Store\InMemoryStore;

/** GEO-P18 (token bucket), GEO-P19 (concurrency), GEO-P21 (circuit breaker) with a frozen clock. */
final class GuardsTest extends TestCase
{
    public function testBucketLetsTwentyMissesPerSecondThrough(): void
    {
        $clock = new MockClock('2026-12-24 12:00:00');
        $bucket = new UpstreamTokenBucket(new ArrayAdapter(), new LockFactory(new InMemoryStore()), $clock, 20);

        $accepted = 0;
        for ($i = 0; $i < 21; $i++) {
            $accepted += $bucket->tryConsume() ? 1 : 0;
        }
        self::assertSame(20, $accepted, '21 misses in one second: 20 go upstream, 1 is a 503');

        $clock->modify('+50 milliseconds');
        self::assertTrue($bucket->tryConsume(), 'one token refilled after 1/20 s');
        self::assertFalse($bucket->tryConsume());

        $clock->modify('+10 seconds');
        $accepted = 0;
        for ($i = 0; $i < 30; $i++) {
            $accepted += $bucket->tryConsume() ? 1 : 0;
        }
        self::assertSame(20, $accepted, 'burst never exceeds the rate');
    }

    /** Nominatim usage policy: one request per second for the whole application (services.yaml wires 1). */
    public function testBucketAtOnePerSecond(): void
    {
        $clock = new MockClock('2026-12-24 12:00:00');
        $bucket = new UpstreamTokenBucket(new ArrayAdapter(), new LockFactory(new InMemoryStore()), $clock, 1);

        self::assertTrue($bucket->tryConsume());
        $clock->modify('+999 milliseconds');
        self::assertFalse($bucket->tryConsume());
        $clock->modify('+2 milliseconds');
        self::assertTrue($bucket->tryConsume());
        $clock->modify('+1 hour');
        self::assertTrue($bucket->tryConsume());
        self::assertFalse($bucket->tryConsume(), 'idle time never builds up a burst');
    }

    public function testConcurrencyLimiterHandsOutAtMostNSlots(): void
    {
        $limiter = new ConcurrencyLimiter(new LockFactory(new InMemoryStore()), 4);

        $slots = [];
        for ($i = 0; $i < 6; $i++) {
            $slots[] = $limiter->acquire();
        }

        self::assertCount(4, array_filter($slots));
        self::assertNull($slots[4]);
        $slots[0]?->release();
        self::assertNotNull($limiter->acquire(), 'a released slot is reused');
    }

    public function testBreakerOpensForThirtySecondsAndHalfOpens(): void
    {
        $clock = new MockClock('2026-12-24 12:00:00');
        $logs = new TestHandler();
        $breaker = new CircuitBreaker(new ArrayAdapter(), $clock, new Logger('geocoding', [$logs]));

        for ($i = 0; $i < 4; $i++) {
            $breaker->recordFailure('status_5xx', 'inst-a', 'user-a');
        }
        self::assertNull($breaker->retryAfter(), '4 failures: still closed');
        $breaker->recordFailure('status_5xx', 'inst-a', 'user-a');
        self::assertSame(30, $breaker->retryAfter());
        self::assertTrue($logs->hasWarningThatContains('geocoding.circuit_open'));

        $clock->modify('+29 seconds');
        self::assertSame(1, $breaker->retryAfter());
        $clock->modify('+1 second');
        self::assertNull($breaker->retryAfter(), 'half-open after 30 s');

        $breaker->recordFailure('status_5xx', 'inst-a', 'user-a');
        self::assertSame(30, $breaker->retryAfter(), 'a failure while half-open opens it again');

        $clock->modify('+31 seconds');
        $breaker->recordSuccess();
        $breaker->recordFailure('status_5xx', 'inst-a', 'user-a');
        self::assertNull($breaker->retryAfter(), 'success resets the failure count');
    }
    /** G1-R01: the timeouts must come from at least 2 INSTANCES, so one instance cannot switch geocoding off. */
    public function testTimeoutsOfOneInstanceNeverOpenTheCircuit(): void
    {
        [$breaker] = $this->breaker();

        foreach (['u1', 'u2', 'u3', 'u4', 'u5'] as $user) {
            for ($i = 0; $i < 3; $i++) {
                $breaker->recordFailure(CircuitBreaker::REASON_TIMEOUT, 'inst-a', $user);
            }
        }

        self::assertNull($breaker->retryAfter(), '15 timeouts, 5 users, but 1 instance');
    }

    public function testTimeoutsOfTwoInstancesOpenTheCircuit(): void
    {
        [$breaker, $logs] = $this->breaker();

        foreach ([['inst-a', 'a1'], ['inst-a', 'a2'], ['inst-b', 'b1']] as [$instance, $user]) {
            for ($i = 0; $i < 3; $i++) {
                $breaker->recordFailure(CircuitBreaker::REASON_TIMEOUT, $instance, $user);
            }
        }
        self::assertNull($breaker->retryAfter(), '9 timeouts');
        $breaker->recordFailure(CircuitBreaker::REASON_TIMEOUT, 'inst-b', 'b2');

        self::assertSame(30, $breaker->retryAfter(), '10 timeouts from 2 instances');
        self::assertTrue($logs->hasWarningThatContains('geocoding.circuit_open'));
        foreach ($logs->getRecords() as $record) {
            self::assertStringNotContainsString('inst-', json_encode($record->context, \JSON_THROW_ON_ERROR));
        }
    }

    /** G1-R01: one caller adds at most 3 timeouts per window; beyond that it is penalized, not counted. */
    public function testACallerAddsAtMostThreeTimeoutsAndIsThenPenalized(): void
    {
        [$breaker, , $clock] = $this->breaker();

        for ($i = 0; $i < 2; $i++) {
            $breaker->recordFailure(CircuitBreaker::REASON_TIMEOUT, 'inst-a', 'attacker');
            self::assertNull($breaker->penalty('inst-a', 'attacker'));
        }
        $breaker->recordFailure(CircuitBreaker::REASON_TIMEOUT, 'inst-a', 'attacker');
        self::assertSame(CircuitBreaker::PENALTY_SECONDS, $breaker->penalty('inst-a', 'attacker'), 'third timeout: penalty');
        self::assertNull($breaker->penalty('inst-a', 'other-user'), 'the penalty is per caller');

        // Even if it gets through (e.g. a request already in flight), the caller adds nothing more.
        for ($i = 0; $i < 20; $i++) {
            $breaker->recordFailure(CircuitBreaker::REASON_TIMEOUT, 'inst-a', 'attacker');
        }
        foreach (['b1', 'b2'] as $user) {
            for ($i = 0; $i < 3; $i++) {
                $breaker->recordFailure(CircuitBreaker::REASON_TIMEOUT, 'inst-b', $user);
            }
        }
        self::assertNull($breaker->retryAfter(), '3 (capped) + 6 = 9 < 10');

        $clock->modify('+' . CircuitBreaker::PENALTY_SECONDS . ' seconds');
        self::assertNull($breaker->penalty('inst-a', 'attacker'), 'penalty expires');
    }

    /** G1-R01: closing the circuit clears the timeouts, a single new timeout cannot reopen it. */
    public function testClosingTheCircuitClearsTheTimeouts(): void
    {
        [$breaker, , $clock] = $this->breaker();
        foreach ([['inst-a', 'a1'], ['inst-a', 'a2'], ['inst-b', 'b1'], ['inst-b', 'b2']] as [$instance, $user]) {
            for ($i = 0; $i < 3; $i++) {
                $breaker->recordFailure(CircuitBreaker::REASON_TIMEOUT, $instance, $user);
            }
        }
        self::assertNotNull($breaker->retryAfter());

        $clock->modify('+10 seconds'); // still inside the 30 s timeout window when the circuit closes early
        $breaker->recordSuccess();
        self::assertNull($breaker->retryAfter());
        $breaker->recordFailure(CircuitBreaker::REASON_TIMEOUT, 'inst-c', 'c1');

        self::assertNull($breaker->retryAfter(), 'old timeouts were cleared on close');
    }

    public function testTimeoutsOutsideTheWindowDoNotCount(): void
    {
        [$breaker, , $clock] = $this->breaker();

        for ($i = 0; $i < 9; $i++) {
            $breaker->recordFailure(CircuitBreaker::REASON_TIMEOUT, 'inst-' . $i, 'u');
        }
        $clock->modify('+31 seconds');
        $breaker->recordFailure(CircuitBreaker::REASON_TIMEOUT, 'inst-x', 'u');
        self::assertNull($breaker->retryAfter(), 'only 1 timeout within the last 30 s');

        for ($i = 0; $i < 4; $i++) {
            $breaker->recordFailure(CircuitBreaker::REASON_TIMEOUT, 'inst-y' . $i, 'u');
        }
        $breaker->recordFailure('transport', 'inst-y', 'u');
        self::assertNull($breaker->retryAfter(), 'timeouts and hard failures are counted apart');
    }

    /** @return array{CircuitBreaker, TestHandler, MockClock} */
    private function breaker(): array
    {
        $clock = new MockClock('2026-12-24 12:00:00');
        $logs = new TestHandler();

        return [new CircuitBreaker(new ArrayAdapter(), $clock, new Logger('geocoding', [$logs])), $logs, $clock];
    }
}
