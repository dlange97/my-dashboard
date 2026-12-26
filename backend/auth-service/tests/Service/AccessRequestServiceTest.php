<?php

declare(strict_types=1);

namespace App\Tests\Service;

use App\Entity\AccessRequest;
use App\Entity\Instance;
use App\Entity\User;
use App\Repository\AccessRequestRepository;
use App\Repository\InstanceRepository;
use App\Repository\UserRepository;
use App\Security\PermissionService;
use App\Service\AccessRequestService;
use App\Service\NotificationGateway;
use MyDashboard\Shared\RequestId\RequestIdStorage;
use PHPUnit\Framework\MockObject\MockObject;
use PHPUnit\Framework\TestCase;
use Psr\Log\LoggerInterface;
use Symfony\Component\Validator\Exception\ValidationFailedException;

final class AccessRequestServiceTest extends TestCase
{
    private InstanceRepository&MockObject $instanceRepository;
    private UserRepository&MockObject $userRepository;
    private AccessRequestRepository&MockObject $accessRequestRepository;
    private PermissionService&MockObject $permissionService;
    private NotificationGateway&MockObject $notificationGateway;
    private LoggerInterface&MockObject $logger;
    private AccessRequestService $service;

    protected function setUp(): void
    {
        $this->instanceRepository      = $this->createMock(InstanceRepository::class);
        $this->userRepository          = $this->createMock(UserRepository::class);
        $this->accessRequestRepository = $this->createMock(AccessRequestRepository::class);
        $this->permissionService       = $this->createMock(PermissionService::class);
        $this->notificationGateway     = $this->createMock(NotificationGateway::class);
        $this->logger                  = $this->createMock(LoggerInterface::class);

        $requestId = new RequestIdStorage();
        $requestId->set('req-12345678');

        $this->service = new AccessRequestService(
            $this->instanceRepository,
            $this->userRepository,
            $this->accessRequestRepository,
            $this->permissionService,
            $this->notificationGateway,
            $requestId,
            $this->logger,
        );
    }

    public function testHostSubdomainWinsOverPayloadField(): void
    {
        $this->instanceRepository->expects(self::once())->method('findBySubdomain')->with('acme')->willReturn($this->instance('i-acme'));
        $this->userRepository->method('findActiveMembers')->willReturn([]);
        $this->notificationGateway->method('sendRequestAccess')->willReturn(true);

        $this->service->sendRequest(['email' => 'a@example.com', 'subdomain' => 'other'], 'ACME');
    }

    public function testReservedHostLabelFallsBackToPayloadField(): void
    {
        $this->instanceRepository->expects(self::once())->method('findBySubdomain')->with('acme')->willReturn(null);

        $this->service->sendRequest(['email' => 'a@example.com', 'subdomain' => ' Acme '], 'app');
    }

    public function testNoSubdomainAnywhereIs422(): void
    {
        $this->expectException(ValidationFailedException::class);
        $this->expectExceptionMessage('subdomain');

        $this->service->sendRequest(['email' => 'a@example.com'], null);
    }

    public function testEmptyEmailIs422(): void
    {
        $this->expectException(ValidationFailedException::class);

        $this->service->sendRequest(['email' => ' ', 'subdomain' => 'acme'], null);
    }

    public function testUnknownInstanceIsOnlyLogged(): void
    {
        $this->instanceRepository->method('findBySubdomain')->willReturn(null);
        $this->accessRequestRepository->expects(self::never())->method('save');
        $this->notificationGateway->expects(self::never())->method('sendRequestAccess');
        $this->logger->expects(self::once())->method('info')->with(self::stringContains('unknown instance'));

        $this->service->sendRequest(['email' => 'a@example.com'], 'ghost');
    }

    public function testStoresRequestAndNotifiesOnlyAdministratorsInInstanceContext(): void
    {
        $admin   = $this->user('admin-1', 'admin@example.com');
        $regular = $this->user('user-1', 'user@example.com');

        $this->instanceRepository->method('findBySubdomain')->willReturn($this->instance('i-acme'));
        $this->userRepository->expects(self::once())->method('findActiveMembers')->with('i-acme')->willReturn([$admin, $regular]);
        $this->permissionService->method('userHasPermission')
            ->willReturnCallback(static fn(User $user, string $permission): bool => $user->getId() === 'admin-1' && $permission === 'users.assign_roles');

        $this->accessRequestRepository->expects(self::once())->method('save')->with(self::callback(
            static fn(AccessRequest $request): bool => $request->getInstanceId() === 'i-acme'
                && $request->getEmail() === 'requester@example.com'
                && $request->getFirstName() === 'John'
                && $request->getMessage() === null
                && $request->getRequestId() === 'req-12345678'
                && $request->getStatus() === AccessRequest::STATUS_PENDING,
        ));

        $this->notificationGateway->expects(self::once())
            ->method('sendRequestAccess')
            ->with(
                ['email' => 'requester@example.com', 'firstName' => 'John', 'lastName' => 'Doe', 'message' => ''],
                [['id' => 'admin-1', 'email' => 'admin@example.com', 'instanceId' => 'i-acme']],
            )
            ->willReturn(true);

        $this->service->sendRequest([
            'email'     => '  Requester@Example.com ',
            'firstName' => ' John ',
            'lastName'  => 'Doe',
            'message'   => '   ',
        ], 'acme');
    }

    public function testLinksAreStrippedAndFieldsAreCutBeforeStoringAndNotifying(): void
    {
        $this->instanceRepository->method('findBySubdomain')->willReturn($this->instance('i-acme'));
        $this->userRepository->method('findActiveMembers')->willReturn([]);
        $this->accessRequestRepository->expects(self::once())->method('save')->with(self::callback(
            static fn(AccessRequest $request): bool => $request->getMessage() === 'Click [link] to verify, also [link] and [link]'
                && $request->getFirstName() === '[link]'
                && mb_strlen((string) $request->getLastName()) === 100,
        ));
        $this->notificationGateway->expects(self::once())->method('sendRequestAccess')->with(
            self::callback(static fn(array $data): bool => !str_contains(implode(' ', $data), 'evil.example') && !str_contains(implode(' ', $data), 'http')),
            self::anything(),
        )->willReturn(true);

        $this->service->sendRequest([
            'email'     => 'a@example.com',
            'firstName' => 'https://evil.example/login',
            'lastName'  => str_repeat('x', 150),
            'message'   => 'Click http://evil.example/login to verify, also www.evil.example/x and https://evil.example',
        ], 'acme');
    }

    public function testDailyLimitPerInstanceStopsFlooding(): void
    {
        $this->instanceRepository->method('findBySubdomain')->willReturn($this->instance('i-acme'));
        $this->accessRequestRepository->method('hasPendingSince')->willReturn(false);
        $this->accessRequestRepository->method('countPending')->willReturn(20);
        $this->accessRequestRepository->expects(self::never())->method('save');
        $this->notificationGateway->expects(self::never())->method('sendRequestAccess');

        $this->service->sendRequest(['email' => 'new@example.com'], 'acme');
    }

    public function testRepeatedRequestIsNotStoredNorNotifiedAgain(): void
    {
        $this->instanceRepository->method('findBySubdomain')->willReturn($this->instance('i-acme'));
        $this->accessRequestRepository->method('hasPendingSince')->willReturn(true);
        $this->accessRequestRepository->expects(self::never())->method('save');
        $this->notificationGateway->expects(self::never())->method('sendRequestAccess');

        $this->service->sendRequest(['email' => 'a@example.com'], 'acme');
    }

    public function testPublishFailureIsLoggedWithoutError(): void
    {
        $this->instanceRepository->method('findBySubdomain')->willReturn($this->instance('i-acme'));
        $this->userRepository->method('findActiveMembers')->willReturn([]);
        $this->notificationGateway->method('sendRequestAccess')->willReturn(false);
        $this->logger->expects(self::once())->method('error');

        $this->service->sendRequest(['email' => 'a@example.com'], 'acme');
    }

    public function testCountPendingUsesThirtyDayWindow(): void
    {
        $this->accessRequestRepository->expects(self::once())->method('countPending')
            ->with('i-acme', self::callback(static fn(\DateTimeImmutable $since): bool => $since < new \DateTimeImmutable('-29 days') && $since > new \DateTimeImmutable('-31 days')))
            ->willReturn(3);

        self::assertSame(3, $this->service->countPending('i-acme'));
    }

    private function instance(string $id): Instance
    {
        $instance = $this->createMock(Instance::class);
        $instance->method('getId')->willReturn($id);

        return $instance;
    }

    private function user(string $id, string $email): User
    {
        return (new User())
            ->setId($id)
            ->setEmail($email)
            ->setRoles(['ROLE_USER']);
    }
}
