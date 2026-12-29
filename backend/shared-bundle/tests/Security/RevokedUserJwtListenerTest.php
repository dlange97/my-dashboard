<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Tests\Security;

use Doctrine\DBAL\Connection;
use Lexik\Bundle\JWTAuthenticationBundle\Event\JWTDecodedEvent;
use MyDashboard\Shared\Security\Revocation\RevokedUserJwtListener;
use MyDashboard\Shared\Security\Revocation\RevokedUserStore;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

final class RevokedUserJwtListenerTest extends TestCase
{
    private const AT = 1_800_000_000;

    /** @return iterable<string, array{array<string, mixed>, bool}> */
    public static function payloads(): iterable
    {
        yield 'issued before the deactivation' => [['id' => 'u-1', 'iat' => self::AT - 1, 'exp' => self::AT + 899, 'instances' => []], false];
        yield 'issued in the same second' => [['id' => 'u-1', 'iat' => self::AT, 'exp' => self::AT + 900, 'instances' => []], false];
        yield 'issued after the deactivation' => [['id' => 'u-1', 'iat' => self::AT + 1, 'exp' => self::AT + 901, 'instances' => []], true];
        yield 'another user' => [['id' => 'u-2', 'iat' => self::AT - 1, 'exp' => self::AT + 899, 'instances' => []], true];
        yield 'no iat' => [['id' => 'u-2'], false];
        yield 'legacy token without instances' => [['id' => 'u-2', 'iat' => self::AT + 1], false];
        yield 'lifetime above the cap' => [['id' => 'u-2', 'iat' => self::AT + 1, 'exp' => self::AT + 2_592_001, 'instances' => []], false];
        yield 'string iat' => [['id' => 'u-2', 'iat' => (string) self::AT, 'instances' => []], false];
        yield 'no id' => [['iat' => self::AT + 1], false];
        yield 'bad id' => [['id' => "u-2\n", 'iat' => self::AT + 1], false];
    }

    /**
     * @param array<string, mixed> $payload
     */
    #[DataProvider('payloads')]
    public function testDecision(array $payload, bool $valid): void
    {
        $connection = $this->createMock(Connection::class);
        $connection->method('fetchOne')->willReturnCallback(static fn (string $sql, array $params): mixed => $params[0] === 'u-1' ? (string) self::AT : false);
        $event = new JWTDecodedEvent($payload);

        (new RevokedUserJwtListener(new RevokedUserStore($connection)))($event);

        self::assertSame($valid, $event->isValid());
    }

    public function testAlreadyInvalidTokenIsNotLookedUp(): void
    {
        $connection = $this->createMock(Connection::class);
        $connection->expects(self::never())->method('fetchOne');
        $event = new JWTDecodedEvent(['id' => 'u-1', 'iat' => 1, 'exp' => 901, 'instances' => []]);
        $event->markAsInvalid();

        (new RevokedUserJwtListener(new RevokedUserStore($connection)))($event);

        self::assertFalse($event->isValid());
    }

    public function testDatabaseErrorFailsClosed(): void
    {
        $connection = $this->createMock(Connection::class);
        $connection->method('fetchOne')->willThrowException(new \RuntimeException('db down'));

        $this->expectException(\RuntimeException::class);
        (new RevokedUserJwtListener(new RevokedUserStore($connection)))(new JWTDecodedEvent(['id' => 'u-1', 'iat' => 1, 'exp' => 901, 'instances' => []]));
    }
}
