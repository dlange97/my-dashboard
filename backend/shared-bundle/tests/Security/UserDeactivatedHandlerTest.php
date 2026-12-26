<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Tests\Security;

use Doctrine\DBAL\Connection;
use MyDashboard\Shared\Message\UserDeactivated;
use MyDashboard\Shared\Security\Revocation\RevokedUserStore;
use MyDashboard\Shared\Security\Revocation\UserDeactivatedHandler;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;
use Psr\Log\AbstractLogger;

final class UserDeactivatedHandlerTest extends TestCase
{
    private const NOW = 1_800_000_000;

    /** @return iterable<string, array{UserDeactivated, bool, string|null}> */
    public static function messages(): iterable
    {
        yield 'now' => [new UserDeactivated('u-1', self::NOW), true, null];
        yield 'past' => [new UserDeactivated('u-1', self::NOW - 3600), true, null];
        yield 'auth margin (+2 s)' => [new UserDeactivated('u-1', self::NOW + 2), true, null];
        yield 'at the skew bound' => [new UserDeactivated('u-1', self::NOW + UserDeactivatedHandler::MAX_FUTURE_SECONDS), true, null];
        yield 'L2-02: beyond the skew bound' => [new UserDeactivated('u-1', self::NOW + UserDeactivatedHandler::MAX_FUTURE_SECONDS + 1), false, 'error'];
        yield 'L2-02: far future' => [new UserDeactivated('u-1', PHP_INT_MAX), false, 'error'];
        yield 'zero at' => [new UserDeactivated('u-1', 0), false, 'warning'];
        yield 'bad user id' => [new UserDeactivated("u-1\n", self::NOW), false, 'warning'];
    }

    #[DataProvider('messages')]
    public function testRevokesOnlyPlausibleMessages(UserDeactivated $message, bool $revoked, ?string $level): void
    {
        $connection = $this->createMock(Connection::class);
        $connection->expects($revoked ? self::exactly(2) : self::never())->method('executeStatement')->willReturn(1);
        $logger = new class () extends AbstractLogger {
            /** @var list<string> */
            public array $levels = [];

            public function log($level, \Stringable|string $message, array $context = []): void
            {
                $this->levels[] = (string) $level;
            }
        };

        (new UserDeactivatedHandler(new RevokedUserStore($connection), $logger, static fn (): int => self::NOW))($message);

        self::assertSame($revoked ? ['info'] : [$level], $logger->levels);
    }
}
