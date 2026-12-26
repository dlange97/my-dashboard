<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Tests\Live;

use MyDashboard\Shared\Live\LiveEnvelope;
use MyDashboard\Shared\Live\LiveEvent;
use PHPUnit\Framework\TestCase;

final class LiveEnvelopeTest extends TestCase
{
    public function testSnapshotOfEveryEvent(): void
    {
        foreach (LiveEvent::cases() as $event) {
            $e = LiveEnvelope::create($event, LiveEnvelope::TYPE_NOTE, '42', 3, 'inst-1', 'actor-1', 5, new \DateTimeImmutable('2026-12-26 10:11:12.345678', new \DateTimeZone('Europe/Warsaw')));

            self::assertSame(1, $e['v']);
            self::assertSame($event->value, $e['event']);
            self::assertSame('2026-12-26T09:11:12Z', $e['occurredAt'], 'UTC, whole seconds');
            self::assertSame($event->carriesActor() ? 'actor-1' : null, $e['actorId'], $event->value . ': actorId only in E1-E5');
            if ($event === LiveEvent::ChecklistFeedAdvanced) {
                self::assertNull($e['resourceId']);
                self::assertNull($e['version']);
            }
            self::assertSame($event === LiveEvent::InboxChanged, array_key_exists('unreadCount', $e), 'unreadCount only in E8');
            self::assertArrayNotHasKey('originId', $e);
            self::assertLessThanOrEqual(512, strlen(LiveEnvelope::encode($e)));
            self::assertStringNotContainsString("\n", LiveEnvelope::encode($e));
        }
    }

    public function testClosedSchema(): void
    {
        $e = LiveEnvelope::create(LiveEvent::ResourceUpdated, LiveEnvelope::TYPE_TODO, '1', 1, 'i');
        foreach (
            [
            ['title' => 'secret'],
            ['resourceType' => 'translations'],
            ['resourceId' => "1\ndata: x"],
            ['version' => 0],
            ['event' => 'ResourceAccessRevoked', 'actorId' => 'a'],
            ['originId' => 'short'],
            ['occurredAt' => '2026-12-26T10:11:12.123Z'],
            ['event' => 'InstanceSettingsChanged'],
            ] as $override
        ) {
            try {
                LiveEnvelope::assertValid(array_replace($e, $override));
                self::fail('accepted ' . json_encode($override));
            } catch (\InvalidArgumentException) {
                self::addToAssertionCount(1);
            }
        }
    }

    public function testOrigin(): void
    {
        $e = LiveEnvelope::create(LiveEvent::ResourceUpdated, LiveEnvelope::TYPE_TODO, '1', 1, 'i');

        self::assertSame('tab-1234abcd', LiveEnvelope::withOrigin($e, 'tab-1234abcd')['originId']);
        foreach (["abc\ndef12", str_repeat('a', 200), '{"x":1}', 'short'] as $bad) {
            self::assertFalse(LiveEnvelope::isValidOrigin($bad));
        }
    }
}
