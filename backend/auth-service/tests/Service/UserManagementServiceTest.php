<?php

declare(strict_types=1);

namespace App\Tests\Service;

use App\Entity\User;
use App\Repository\RefreshTokenRepository;
use App\Repository\UserRepository;
use App\Security\PermissionService;
use App\Repository\UserInviteRepository;
use App\Service\Locale\LanguagePolicy;
use App\Service\UserManagementService;
use App\Service\UserDeactivationRelay;
use App\Entity\UserDeactivationOutbox;
use App\Repository\UserDeactivationOutboxRepository;
use Doctrine\ORM\EntityManagerInterface;
use MyDashboard\Shared\Message\UserDeactivated;
use Psr\Log\NullLogger;
use Symfony\Component\Messenger\Envelope;
use Symfony\Component\Messenger\MessageBusInterface;
use PHPUnit\Framework\Attributes\AllowMockObjectsWithoutExpectations;
use PHPUnit\Framework\MockObject\MockObject;
use PHPUnit\Framework\MockObject\Stub;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Validator\Exception\ValidationFailedException;
use Symfony\Component\HttpKernel\Exception\ConflictHttpException;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Validator\ConstraintViolationList;
use Symfony\Component\Validator\Validator\ValidatorInterface;

#[AllowMockObjectsWithoutExpectations]
final class UserManagementServiceTest extends TestCase
{
    private UserRepository&Stub $userRepository;
    private PermissionService&Stub $permissionService;
    private RefreshTokenRepository&MockObject $refreshTokens;
    private UserInviteRepository&MockObject $inviteService;
    private ValidatorInterface&Stub $validator;
    private EntityManagerInterface&MockObject $em;
    private MessageBusInterface&Stub $bus;
    private UserManagementService $service;

    protected function setUp(): void
    {
        $this->userRepository = self::createStub(UserRepository::class);
        $this->permissionService = self::createStub(PermissionService::class);
        $this->refreshTokens = $this->createMock(RefreshTokenRepository::class);
        $this->inviteService = $this->createMock(UserInviteRepository::class);
        $this->validator = self::createStub(ValidatorInterface::class);
        $this->em = $this->createMock(EntityManagerInterface::class);
        $this->bus = self::createStub(MessageBusInterface::class);
        $this->bus->method('dispatch')->willReturnCallback(static fn (object $m): Envelope => new Envelope($m));

        $this->service = $this->serviceWith($this->bus);
    }

    public function testFindOrFailReturnsUser(): void
    {
        $user = $this->makeUser('user-1')->setInstanceId('inst-1');
        $this->userRepository->method('findById')->willReturn($user);

        $result = $this->service->findOrFail('user-1', 'inst-1');
        $this->assertSame($user, $result);
    }

    public function testFindOrFailHidesUserOfAnotherInstance(): void
    {
        $this->userRepository->method('findById')->willReturn($this->makeUser('user-1')->setInstanceId('inst-2'));

        $this->expectException(NotFoundHttpException::class);
        $this->service->findOrFail('user-1', 'inst-1');
    }

    public function testFindOrFailThrowsNotFound(): void
    {
        $this->userRepository->method('findById')->willReturn(null);

        $this->expectException(NotFoundHttpException::class);
        $this->service->findOrFail('nonexistent', 'inst-1');
    }

    public function testUpdateUserUpdatesEmail(): void
    {
        $user = $this->makeUser('user-1');
        $this->validator->method('validate')->willReturn(new ConstraintViolationList());
        $this->userRepository->method('findByEmail')->willReturn(null);
        $this->em->expects($this->once())->method('flush');

        $this->service->updateUser($user, ['email' => 'new@example.com']);

        $this->assertSame('new@example.com', $user->getEmail());
    }

    public function testUpdateUserThrowsOnEmptyEmail(): void
    {
        $user = $this->makeUser('user-1');

        $this->expectException(ValidationFailedException::class);
        $this->expectExceptionMessage('Email cannot be empty.');

        $this->service->updateUser($user, ['email' => '']);
    }

    public function testUpdateUserThrowsOnDuplicateEmail(): void
    {
        $user = $this->makeUser('user-1');
        $existing = $this->makeUser('user-2');
        $existing->setEmail('taken@example.com');

        $this->userRepository->method('findByEmail')->willReturn($existing);

        $this->expectException(ConflictHttpException::class);

        $this->service->updateUser($user, ['email' => 'taken@example.com']);
    }

    public function testUpdateUserUpdatesRole(): void
    {
        $user = $this->makeUser('user-1');
        $this->permissionService->method('isRoleSupported')->willReturn(true);
        $this->validator->method('validate')->willReturn(new ConstraintViolationList());

        $this->service->updateUser($user, ['role' => 'ROLE_EDITOR']);

        $this->assertContains('ROLE_EDITOR', $user->getRoles());
    }

    public function testUpdateUserThrowsOnUnsupportedRole(): void
    {
        $user = $this->makeUser('user-1');
        $this->permissionService->method('isRoleSupported')->willReturn(false);

        $this->expectException(ValidationFailedException::class);
        $this->expectExceptionMessage('Unsupported role.');

        $this->service->updateUser($user, ['role' => 'ROLE_BAD']);
    }

    public function testUpdateUserThrowsOnUnsupportedLanguage(): void
    {
        $user = $this->makeUser('user-1');

        $this->expectException(ValidationFailedException::class);
        $this->expectExceptionMessage('Unsupported language');

        $this->service->updateUser($user, ['language' => 'de']);
    }

    public function testAssignRoleSetsNewRole(): void
    {
        $user = $this->makeUser('user-1');
        $this->permissionService->method('isRoleSupported')->willReturn(true);
        $this->em->expects($this->once())->method('flush');

        $this->service->assignRole($user, 'ROLE_EDITOR');

        $this->assertContains('ROLE_EDITOR', $user->getRoles());
    }

    public function testAssignRoleThrowsOnUnsupported(): void
    {
        $user = $this->makeUser('user-1');
        $this->permissionService->method('isRoleSupported')->willReturn(false);

        $this->expectException(ValidationFailedException::class);

        $this->service->assignRole($user, 'ROLE_BAD');
    }

    public function testSoftDeleteDeactivatesUser(): void
    {
        $user = $this->makeUser('user-1');
        $admin = $this->makeUser('admin-1');
        $this->em->expects($this->exactly(2))->method('flush');

        $this->service->softDelete($user, $admin);

        $this->assertSame(User::STATUS_INACTIVE, $user->getStatus());
    }

    /** SEC-14: deactivation ends every session and revokes pending invitations. */
    public function testSoftDeleteRevokesSessionsAndPendingInvitations(): void
    {
        $user = $this->makeUser('user-1');
        $this->inviteService->expects($this->once())->method('revokeAllPending')->with('user-1');
        $this->refreshTokens->expects($this->once())->method('revokeAllForUser')->with($user, $this->isInstanceOf(\DateTimeImmutable::class));

        $this->service->softDelete($user, $this->makeUser('admin-1'));
    }

    /**
     * K33 / L2-04: the outbox row is persisted BEFORE the flush that commits the status change (same transaction),
     * then published and removed by a second flush.
     */
    public function testSoftDeleteWritesTheOutboxRowInTheDeactivationTransaction(): void
    {
        $calls = [];
        $this->em->method('persist')->willReturnCallback(static function (object $o) use (&$calls): void {
            $calls[] = 'persist:' . $o::class;
        });
        $this->em->method('remove')->willReturnCallback(static function (object $o) use (&$calls): void {
            $calls[] = 'remove:' . $o::class;
        });
        $this->em->method('flush')->willReturnCallback(static function () use (&$calls): void {
            $calls[] = 'flush';
        });

        $this->service->softDelete($this->makeUser('user-1'), $this->makeUser('admin-1'));

        self::assertSame(['persist:' . UserDeactivationOutbox::class, 'flush', 'remove:' . UserDeactivationOutbox::class, 'flush'], $calls);
    }

    /** K33 / SR-L19: the other services learn about the deactivation (fanout); `at` = now + the L2-14 margin. */
    public function testSoftDeletePublishesUserDeactivated(): void
    {
        $bus = $this->createMock(MessageBusInterface::class);
        $before = time();
        $bus->expects($this->once())->method('dispatch')->with($this->callback(
            static fn (object $m): bool => $m instanceof UserDeactivated && $m->userId === 'user-1'
                && $m->at >= $before + UserDeactivationRelay::AT_MARGIN_SECONDS && $m->at <= time() + UserDeactivationRelay::AT_MARGIN_SECONDS,
        ))->willReturnCallback(static fn (object $m): Envelope => new Envelope($m));

        $this->serviceWith($bus)->softDelete($this->makeUser('user-1'), $this->makeUser('admin-1'));
    }

    /** A broker failure never undoes nor fails the deactivation; the outbox row stays for the relay, with backoff. */
    public function testSoftDeleteSurvivesABrokerFailure(): void
    {
        $bus = self::createStub(MessageBusInterface::class);
        $bus->method('dispatch')->willThrowException(new \RuntimeException('broker down'));
        $rows = [];
        $this->em->method('persist')->willReturnCallback(static function (object $o) use (&$rows): void {
            $rows[] = $o;
        });
        $this->em->expects($this->never())->method('remove');
        $user = $this->makeUser('user-1');

        $this->serviceWith($bus)->softDelete($user, $this->makeUser('admin-1'));

        $this->assertSame(User::STATUS_INACTIVE, $user->getStatus());
        self::assertCount(1, $rows);
        self::assertInstanceOf(UserDeactivationOutbox::class, $rows[0]);
        self::assertSame(1, $rows[0]->getAttempts());
        self::assertGreaterThan(time(), $rows[0]->getNextAttemptAt());
    }

    /** SEC-02: assigning a role through the service never removes the platform role. */
    public function testAssignRoleKeepsThePlatformRole(): void
    {
        $user = $this->makeUser('user-1');
        $user->setRoles(['ROLE_ADMIN', 'ROLE_PLATFORM']);
        $this->permissionService->method('isRoleSupported')->willReturn(true);

        $this->service->assignRole($user, 'ROLE_EDITOR');

        $this->assertSame(['ROLE_EDITOR', 'ROLE_PLATFORM'], $user->getStoredRoles());
    }

    public function testSoftDeleteThrowsWhenDeletingSelf(): void
    {
        $user = $this->makeUser('user-1');

        $this->expectException(ConflictHttpException::class);
        $this->expectExceptionMessage('You cannot deactivate your own account.');

        $this->service->softDelete($user, $user);
    }

    private function serviceWith(MessageBusInterface $bus): UserManagementService
    {
        $relay = new UserDeactivationRelay($this->em, self::createStub(UserDeactivationOutboxRepository::class), $bus, new NullLogger());

        return new UserManagementService(
            $this->userRepository,
            $this->permissionService,
            $this->validator,
            $this->em,
            new LanguagePolicy(),
            $this->refreshTokens,
            $this->inviteService,
            $relay,
        );
    }

    private function makeUser(string $id): User
    {
        return (new User())
            ->setId($id)
            ->setEmail($id . '@example.com')
            ->setRoles(['ROLE_USER']);
    }
}
