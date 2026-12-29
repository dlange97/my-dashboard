<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Tests\Live;

use MyDashboard\Shared\Live\LiveEnvelope;
use MyDashboard\Shared\Live\LiveEvent;
use MyDashboard\Shared\Live\Publisher\HubClient;
use MyDashboard\Shared\Live\Publisher\HubPublishException;
use MyDashboard\Shared\Live\Publisher\LiveChangeHandler;
use MyDashboard\Shared\Live\Publisher\PublisherToken;
use MyDashboard\Shared\Message\LiveChange;
use PHPUnit\Framework\TestCase;
use Psr\Log\NullLogger;
use Symfony\Component\Messenger\Envelope;
use Symfony\Component\Messenger\MessageBusInterface;
use Symfony\Component\Messenger\Stamp\DelayStamp;

final class LiveChangeHandlerTest extends TestCase
{
    /** @var list<array{topics: list<string>, data: array<string, mixed>, id: string}> */
    private array $sent = [];
    /** @var list<array{message: object, delay: ?int}> */
    private array $redispatched = [];
    private bool $hubDown = false;

    public function testActorCopyWithOriginOthersWithout(): void
    {
        $envelope = LiveEnvelope::create(LiveEvent::ResourceUpdated, LiveEnvelope::TYPE_NOTE, '7', 2, 'inst', 'a');
        ($this->handler())(new LiveChange($envelope, ['/i/inst/u/a', '/i/inst/u/b'], ['/i/inst/u/a'], 'tab-12345678'));

        self::assertCount(2, $this->sent);
        self::assertSame(['/i/inst/u/a'], $this->sent[0]['topics']);
        self::assertSame('tab-12345678', $this->sent[0]['data']['originId']);
        self::assertSame(['/i/inst/u/b'], $this->sent[1]['topics']);
        self::assertArrayNotHasKey('originId', $this->sent[1]['data']);
    }

    public function testInvalidMessagesAreDropped(): void
    {
        $envelope = LiveEnvelope::create(LiveEvent::ResourceUpdated, LiveEnvelope::TYPE_NOTE, '7', 2, 'inst');
        $handler = $this->handler();
        $handler(new LiveChange($envelope, ['*']));
        $handler(new LiveChange($envelope, ['/i/inst']));
        $handler(new LiveChange($envelope + ['title' => 'x'], ['/i/inst/u/a']));
        $handler(new LiveChange($envelope, ['/i/inst/u/a'], ['/i/inst/u/b'], 'tab-12345678'));

        self::assertSame([], $this->sent);
        self::assertSame([], $this->redispatched);
    }

    public function testLargeRecipientListsStayBelowTheHubBodyLimit(): void
    {
        $topics = array_map(static fn (int $i): string => '/i/' . str_repeat('i', 36) . '/u/' . sprintf('%036d', $i), range(1, 100));
        $envelope = LiveEnvelope::create(LiveEvent::ResourceUpdated, LiveEnvelope::TYPE_NOTE, '7', 2, str_repeat('i', 36));
        ($this->handler())(new LiveChange($envelope, $topics));

        self::assertGreaterThan(1, count($this->sent));
        self::assertSame($topics, array_merge(...array_column($this->sent, 'topics')));
        self::assertCount(count($this->sent), array_unique(array_column($this->sent, 'id')));
    }

    public function testOlderVersionInTheWindowIsSkipped(): void
    {
        $handler = $this->handler();
        $handler(new LiveChange(LiveEnvelope::create(LiveEvent::ResourceUpdated, LiveEnvelope::TYPE_TODO, '1', 5, 'inst'), ['/i/inst/u/a']));
        $handler(new LiveChange(LiveEnvelope::create(LiveEvent::ResourceUpdated, LiveEnvelope::TYPE_TODO, '1', 4, 'inst'), ['/i/inst/u/a']));
        $handler(new LiveChange(LiveEnvelope::create(LiveEvent::ResourceUpdated, LiveEnvelope::TYPE_TODO, '1', 6, 'inst'), ['/i/inst/u/a']));

        self::assertSame([5, 6], array_map(static fn (array $s): int => $s['data']['version'], $this->sent));
    }

    public function testRetriesThreeTimesWithBackoffThenDrops(): void
    {
        $this->hubDown = true;
        $change = new LiveChange(LiveEnvelope::create(LiveEvent::ResourceUpdated, LiveEnvelope::TYPE_TODO, '1', 1, 'inst'), ['/i/inst/u/a']);
        $handler = $this->handler();

        for ($attempt = 0; $attempt <= 3; ++$attempt) {
            $handler($change->withAttempt($attempt));
        }

        self::assertSame([1000, 2000, 4000], array_column($this->redispatched, 'delay'));
        self::assertSame([1, 2, 3], array_map(static fn (array $r): int => $r['message']->attempt, $this->redispatched));
    }

    public function testPublisherTokenIsShortAndPublishOnly(): void
    {
        $claims = PublisherToken::claims('iss', 'aud', 1000);

        self::assertSame(1060, $claims['exp']);
        self::assertSame(['publish'], $claims['authorization_details'][0]['actions']);
        self::assertSame(['/i/*', '/u/*'], array_column($claims['authorization_details'][0]['topics'], 'match'));
        self::assertArrayNotHasKey('mercure', $claims);
    }

    private function handler(): LiveChangeHandler
    {
        $test = $this;
        $hub = new class ($test) implements HubClient {
            public function __construct(private readonly LiveChangeHandlerTest $test)
            {
            }

            public function publish(array $topics, string $data, string $id): void
            {
                $this->test->record($topics, $data, $id);
            }
        };
        $bus = new class ($test) implements MessageBusInterface {
            public function __construct(private readonly LiveChangeHandlerTest $test)
            {
            }

            public function dispatch(object $message, array $stamps = []): Envelope
            {
                $delay = null;
                foreach ($stamps as $stamp) {
                    if ($stamp instanceof DelayStamp) {
                        $delay = $stamp->getDelay();
                    }
                }
                $this->test->redispatch($message, $delay);

                return new Envelope($message);
            }
        };

        return new LiveChangeHandler($hub, $bus, new NullLogger());
    }

    /** @param list<string> $topics */
    public function record(array $topics, string $data, string $id): void
    {
        if ($this->hubDown) {
            throw new HubPublishException('down');
        }
        $this->sent[] = ['topics' => $topics, 'data' => (array) json_decode($data, true), 'id' => $id];
    }

    public function redispatch(object $message, ?int $delay): void
    {
        $this->redispatched[] = ['message' => $message, 'delay' => $delay];
    }
}
