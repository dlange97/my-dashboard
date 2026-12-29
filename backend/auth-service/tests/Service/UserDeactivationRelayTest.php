<?php

declare(strict_types=1);

namespace App\Tests\Service;

use App\Entity\UserDeactivationOutbox;
use App\Repository\UserDeactivationOutboxRepository;
use App\Service\UserDeactivationRelay;
use Doctrine\ORM\EntityManagerInterface;
use MyDashboard\Shared\Message\UserDeactivated;
use PHPUnit\Framework\TestCase;
use Psr\Log\AbstractLogger;
use Symfony\Component\Messenger\Envelope;
use Symfony\Component\Messenger\MessageBusInterface;

/** K33 / L2-04: the outbox relay retries after a broker outage, keeps `at` and backs off. */
final class UserDeactivationRelayTest extends TestCase
{
    private const NOW = 1_800_000_000;

    public function testRelayRetriesUntilTheBrokerAcceptsAndKeepsTheOriginalAt(): void
    {
        $row = new UserDeactivationOutbox('user-1', self::NOW - 598, self::NOW - 600);
        $repository = $this->createMock(UserDeactivationOutboxRepository::class);
        $repository->method('findDue')->willReturn([$row]);
        $repository->method('backlog')->willReturn(['pending' => 0, 'oldestAgeSeconds' => 0]);
        $em = $this->createMock(EntityManagerInterface::class);
        $em->expects(self::once())->method('remove')->with($row);
        $sent = [];
        $bus = $this->createMock(MessageBusInterface::class);
        $bus->method('dispatch')->willReturnCallback(static function (object $m) use (&$sent): Envelope {
            $sent[] = $m;

            return new Envelope($m);
        });
        $logger = $this->logger();

        $result = (new UserDeactivationRelay($em, $repository, $bus, $logger, static fn (): int => self::NOW))->relayDue();

        self::assertSame(['sent' => 1, 'failed' => 0, 'pending' => 0, 'oldestAgeSeconds' => 0], $result);
        self::assertCount(1, $sent);
        self::assertInstanceOf(UserDeactivated::class, $sent[0]);
        self::assertSame('user-1', $sent[0]->userId);
        self::assertSame(self::NOW - 598, $sent[0]->at, 'a retry never moves `at` (a reactivated user keeps the new session)');
        self::assertSame([], $this->records->getArrayCopy(), 'first attempt: nothing to report');
    }

    public function testBrokerOutageKeepsTheRowWithBackoffAndStopsTheBatch(): void
    {
        $first = new UserDeactivationOutbox('user-1', self::NOW, self::NOW);
        $second = new UserDeactivationOutbox('user-2', self::NOW, self::NOW);
        $repository = $this->createMock(UserDeactivationOutboxRepository::class);
        $repository->method('findDue')->willReturn([$first, $second]);
        $repository->method('backlog')->willReturn(['pending' => 2, 'oldestAgeSeconds' => 0]);
        $em = $this->createMock(EntityManagerInterface::class);
        $em->expects(self::never())->method('remove');
        $bus = $this->createMock(MessageBusInterface::class);
        $bus->expects(self::once())->method('dispatch')->willThrowException(new \RuntimeException('broker down'));
        $logger = $this->logger();
        $relay = new UserDeactivationRelay($em, $repository, $bus, $logger, static fn (): int => self::NOW);

        self::assertSame(['sent' => 0, 'failed' => 1, 'pending' => 2, 'oldestAgeSeconds' => 0], $relay->relayDue());
        self::assertSame(1, $first->getAttempts());
        self::assertSame(self::NOW + 10, $first->getNextAttemptAt());
        self::assertSame(0, $second->getAttempts(), 'the batch stops at the first broker error');
        self::assertSame(['error:user_deactivated_publish_failed'], $this->records->getArrayCopy());
    }

    public function testBackoffIsCapped(): void
    {
        $row = new UserDeactivationOutbox('user-1', self::NOW, self::NOW);
        $delays = [];
        for ($i = 0; $i < 12; ++$i) {
            $row->markFailed(self::NOW);
            $delays[] = $row->getNextAttemptAt() - self::NOW;
        }

        self::assertSame([10, 20, 40, 80, 160, 300, 300, 300, 300, 300, 300, 300], $delays);
    }

    public function testLatePublishIsReported(): void
    {
        $row = new UserDeactivationOutbox('user-1', self::NOW - 58, self::NOW - 60);
        $row->markFailed(self::NOW - 50);
        $em = $this->createMock(EntityManagerInterface::class);
        $bus = $this->createMock(MessageBusInterface::class);
        $bus->method('dispatch')->willReturnCallback(static fn (object $m): Envelope => new Envelope($m));
        $logger = $this->logger();

        self::assertTrue((new UserDeactivationRelay($em, $this->createMock(UserDeactivationOutboxRepository::class), $bus, $logger, static fn (): int => self::NOW))->send($row));
        self::assertSame(['warning:user_deactivated_published_late'], $this->records->getArrayCopy());
    }

    /** @var \ArrayObject<int, string> level:message of every log record */
    private \ArrayObject $records;

    private function logger(): AbstractLogger
    {
        $this->records = new \ArrayObject();

        return new class ($this->records) extends AbstractLogger {
            /** @param \ArrayObject<int, string> $records */
            public function __construct(private readonly \ArrayObject $records)
            {
            }

            public function log($level, \Stringable|string $message, array $context = []): void
            {
                $this->records->append($level . ':' . $message);
            }
        };
    }
}
