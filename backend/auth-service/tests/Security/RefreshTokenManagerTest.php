<?php

declare(strict_types=1);

namespace App\Tests\Security;

use App\Entity\RefreshToken;
use App\Entity\User;
use App\Repository\RefreshTokenRepository;
use App\Security\Session\InvalidRefreshTokenException;
use App\Security\Session\RefreshTokenManager;
use App\Security\Session\SessionClientType;
use App\Service\JwtSessionTtlResolver;
use PHPUnit\Framework\Attributes\AllowMockObjectsWithoutExpectations;
use PHPUnit\Framework\MockObject\MockObject;
use PHPUnit\Framework\TestCase;
use Psr\Log\NullLogger;
use Symfony\Component\Clock\MockClock;

#[AllowMockObjectsWithoutExpectations]
final class RefreshTokenManagerTest extends TestCase
{
    private RefreshTokenRepository&MockObject $repository;
    private MockClock $clock;
    private RefreshTokenManager $manager;

    protected function setUp(): void
    {
        $this->repository = $this->createMock(RefreshTokenRepository::class);
        $settings = self::createStub(\App\Repository\JwtSessionSettingRepository::class);
        $settings->method('findLatest')->willReturn(null);
        $ttl = new JwtSessionTtlResolver($settings, new NullLogger(), 3600);
        $this->clock   = new MockClock('2026-12-14 10:00:00');
        $this->manager = new RefreshTokenManager($this->repository, $ttl, $this->clock, new NullLogger());
    }

    private function user(string $status = User::STATUS_ACTIVE): User
    {
        return (new User())->setId('u-1')->setEmail('u@example.com')->setStatus($status);
    }

    private function stored(User $user, string $expires = '+1 hour', ?string $clientType = null): RefreshToken
    {
        $now = $this->clock->now();

        return new RefreshToken(RefreshTokenManager::hash('plain'), 'family-1', $user, $now->modify($expires), $now, $clientType);
    }

    public function testIssueStoresOnlyTheHash(): void
    {
        $saved = null;
        $this->repository->expects(self::once())->method('save')
            ->willReturnCallback(static function (RefreshToken $token) use (&$saved): void {
                $saved = $token;
            });

        $issued = $this->manager->issue($this->user(), SessionClientType::Mobile);

        self::assertSame(64, strlen($issued->token));
        self::assertInstanceOf(RefreshToken::class, $saved);
        self::assertSame(hash('sha256', $issued->token), $saved->getTokenHash());
        self::assertNotSame($issued->token, $saved->getTokenHash());
        self::assertEquals($this->clock->now()->modify('+3600 seconds'), $issued->expiresAt);
    }

    public function testRotateIssuesNewTokenInSameFamily(): void
    {
        $user = $this->user();
        $this->repository->method('findOneByHash')->willReturn($this->stored($user));
        $this->repository->method('markUsed')->willReturn(true);

        $rotated = $this->manager->rotate('plain', SessionClientType::Mobile);

        self::assertSame($user, $rotated->user);
        self::assertSame('family-1', $rotated->refreshToken->familyId);
        self::assertNotSame('plain', $rotated->refreshToken->token);
    }

    public function testConcurrentUseIsTreatedAsReuse(): void
    {
        $this->repository->method('findOneByHash')->willReturn($this->stored($this->user()));
        $this->repository->method('markUsed')->willReturn(false);
        $this->repository->expects(self::once())->method('revokeFamily')->with('family-1');

        $this->expectReason(InvalidRefreshTokenException::REUSED, fn () => $this->manager->rotate('plain', SessionClientType::Mobile));
    }

    public function testExpiredTokenIsRejected(): void
    {
        $this->repository->method('findOneByHash')->willReturn($this->stored($this->user(), '-1 second'));
        $this->repository->expects(self::never())->method('markUsed');

        $this->expectReason(InvalidRefreshTokenException::EXPIRED, fn () => $this->manager->rotate('plain', SessionClientType::Mobile));
    }

    public function testInactiveUserRevokesFamily(): void
    {
        $this->repository->method('findOneByHash')->willReturn($this->stored($this->user(User::STATUS_INACTIVE)));
        $this->repository->expects(self::once())->method('revokeFamily');

        $this->expectReason(InvalidRefreshTokenException::INACTIVE_USER, fn () => $this->manager->rotate('plain', SessionClientType::Mobile));
    }

    public function testUnknownAndOversizedTokensAreRejected(): void
    {
        $this->repository->method('findOneByHash')->willReturn(null);

        $this->expectReason(InvalidRefreshTokenException::UNKNOWN, fn () => $this->manager->rotate('nope', SessionClientType::Web));
        $this->expectReason(InvalidRefreshTokenException::UNKNOWN, fn () => $this->manager->rotate(str_repeat('x', 200), SessionClientType::Web));
    }

    public function testIssueStoresTheClientType(): void
    {
        $saved = null;
        $this->repository->method('save')->willReturnCallback(static function (RefreshToken $token) use (&$saved): void {
            $saved = $token;
        });

        $this->manager->issue($this->user(), SessionClientType::Web);

        self::assertInstanceOf(RefreshToken::class, $saved);
        self::assertSame('web', $saved->getClientType());
    }

    public function testRotationKeepsTheClientTypeOfTheFamily(): void
    {
        $saved = null;
        $this->repository->method('findOneByHash')->willReturn($this->stored($this->user(), clientType: 'mobile'));
        $this->repository->method('markUsed')->willReturn(true);
        $this->repository->method('save')->willReturnCallback(static function (RefreshToken $token) use (&$saved): void {
            $saved = $token;
        });

        $this->manager->rotate('plain', SessionClientType::Mobile);

        self::assertInstanceOf(RefreshToken::class, $saved);
        self::assertSame('mobile', $saved->getClientType());
    }

    public function testClientTypeMismatchIsRefusedWithoutRotationOrRevocation(): void
    {
        $this->repository->method('findOneByHash')->willReturn($this->stored($this->user(), clientType: 'web'));
        $this->repository->expects(self::never())->method('markUsed');
        $this->repository->expects(self::never())->method('revokeFamily');
        $this->repository->expects(self::never())->method('save');

        $this->expectReason(
            InvalidRefreshTokenException::CLIENT_TYPE_MISMATCH,
            fn () => $this->manager->rotate('plain', SessionClientType::Mobile),
        );
    }

    public function testLegacyFamilyWithoutTypeIsBoundOnFirstRefresh(): void
    {
        $saved = null;
        $this->repository->method('findOneByHash')->willReturn($this->stored($this->user()));
        $this->repository->method('markUsed')->willReturn(true);
        $this->repository->method('save')->willReturnCallback(static function (RefreshToken $token) use (&$saved): void {
            $saved = $token;
        });

        $this->manager->rotate('plain', SessionClientType::Web);

        self::assertInstanceOf(RefreshToken::class, $saved);
        self::assertSame('web', $saved->getClientType());
    }

    public function testRevokedTokenIsRejected(): void
    {
        $token = $this->stored($this->user());
        (new \ReflectionProperty(RefreshToken::class, 'revokedAt'))->setValue($token, $this->clock->now());
        $this->repository->method('findOneByHash')->willReturn($token);

        $this->expectReason(InvalidRefreshTokenException::REVOKED, fn () => $this->manager->rotate('plain', SessionClientType::Mobile));
    }

    public function testEveryReasonHasAStableProblemCode(): void
    {
        $expected = [
            InvalidRefreshTokenException::UNKNOWN              => 'refresh_invalid',
            InvalidRefreshTokenException::EXPIRED              => 'refresh_expired',
            InvalidRefreshTokenException::REVOKED              => 'refresh_revoked',
            InvalidRefreshTokenException::REUSED               => 'refresh_reused',
            InvalidRefreshTokenException::INACTIVE_USER        => 'account_inactive',
            InvalidRefreshTokenException::CLIENT_TYPE_MISMATCH => 'client_type_mismatch',
            'something-else'                                   => 'refresh_invalid',
        ];
        foreach ($expected as $reason => $code) {
            self::assertSame($code, (new InvalidRefreshTokenException($reason))->problemCode(), $reason);
        }
    }

    public function testRevokeIgnoresUnknownToken(): void
    {
        $this->repository->method('findOneByHash')->willReturn(null);
        $this->repository->expects(self::never())->method('revokeFamily');

        $this->manager->revoke('unknown');
    }

    private function expectReason(string $reason, callable $call): void
    {
        try {
            $call();
            self::fail('InvalidRefreshTokenException expected');
        } catch (InvalidRefreshTokenException $e) {
            self::assertSame($reason, $e->reason);
        }
    }
}
