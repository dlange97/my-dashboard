<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Tests\Message;

use MyDashboard\Shared\Message\AccessRequested;
use MyDashboard\Shared\Message\ResourceShared;
use MyDashboard\Shared\Message\UserInvited;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Uid\Uuid;

final class IntegrationEventTest extends TestCase
{
    public function testEventsGetUniqueUuidAndOccurredAt(): void
    {
        $first = new ResourceShared('note', '1', 'Note', 'u-2', 'u-1', 'inst-1');
        $second = new ResourceShared('note', '1', 'Note', 'u-2', 'u-1', 'inst-1');

        self::assertTrue(Uuid::isValid($first->getMessageId()));
        self::assertNotSame($first->getMessageId(), $second->getMessageId());
        self::assertLessThanOrEqual(new \DateTimeImmutable(), $first->getOccurredAt());
    }

    public function testExplicitMessageIdIsKeptForRedelivery(): void
    {
        $at = new \DateTimeImmutable('2026-12-14T10:00:00+00:00');
        $id = '0193c8a0-0000-7000-8000-000000000001';

        $invited = new UserInvited('u-2', 'a@b.c', 'ref', 'https://x/invite', [
            'userId' => 'u-1', 'email' => 'admin@x', 'firstName' => 'A', 'lastName' => 'B',
        ], 'inst-1', $id, $at);
        $requested = new AccessRequested(
            ['email' => 'r@x', 'firstName' => '', 'lastName' => '', 'message' => ''],
            [['id' => 'u-1', 'email' => 'admin@x', 'instanceId' => 'inst-1']],
            $id,
            $at,
        );

        self::assertSame($id, $invited->getMessageId());
        self::assertSame($at, $invited->getOccurredAt());
        self::assertSame($id, $requested->getMessageId());
        self::assertSame('inst-1', $requested->recipients[0]['instanceId']);
    }

    public function testEventSurvivesNativeSerialization(): void
    {
        $event = new ResourceShared('event', '7', 'Party', 'u-2', 'u-1', null);

        $copy = unserialize(serialize($event));

        self::assertInstanceOf(ResourceShared::class, $copy);
        self::assertSame($event->getMessageId(), $copy->getMessageId());
        self::assertNull($copy->instanceId);
    }
}
