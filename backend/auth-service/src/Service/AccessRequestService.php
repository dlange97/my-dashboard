<?php

declare(strict_types=1);

namespace App\Service;

use App\Entity\AccessRequest;
use App\Entity\User;
use App\Repository\AccessRequestRepository;
use App\Repository\InstanceRepository;
use App\Repository\UserRepository;
use App\Security\PermissionService;
use MyDashboard\Shared\RequestId\RequestIdStorage;
use MyDashboard\Shared\Validation\Violation;
use Psr\Log\LoggerInterface;
use Symfony\Component\Uid\Uuid;
use Symfony\Component\Validator\Exception\ValidationFailedException;

/**
 * Request for access to one instance (contract K9).
 *
 * The instance comes from the host subdomain (nginx: X-Subdomain); the `subdomain` field is used only
 * when the host carries none. The caller always answers 202 with the same message (no instance
 * enumeration): an unknown instance is only logged. Only administrators of that instance are notified,
 * in its context.
 */
final class AccessRequestService
{
    /** Host labels that are not instances (the app/API entry points): treated as "no subdomain". */
    public const RESERVED_SUBDOMAINS = ['app', 'www', 'api'];

    public const ADMIN_PERMISSIONS = ['users.create', 'users.assign_roles'];

    /** A repeated request (same instance + email) within this window is stored once and notified once. */
    private const DEDUPLICATION_WINDOW = '-24 hours';

    /** Pending requests counted for administrators. */
    private const COUNT_WINDOW = '-30 days';

    /** SEC-13: at most this many requests per instance in 24 hours (spam and notification flooding). */
    private const DAILY_LIMIT_PER_INSTANCE = 20;

    public function __construct(
        private readonly InstanceRepository $instanceRepository,
        private readonly UserRepository $userRepository,
        private readonly AccessRequestRepository $accessRequestRepository,
        private readonly PermissionService $permissionService,
        private readonly NotificationGateway $notificationGateway,
        private readonly RequestIdStorage $requestIdStorage,
        private readonly LoggerInterface $logger,
    ) {
    }

    /**
     * @param array<string, mixed> $data validated RequestAccessInput fields
     * @throws ValidationFailedException when neither the host nor the payload names an instance
     */
    public function sendRequest(array $data, ?string $hostSubdomain): void
    {
        $email     = mb_strtolower(trim((string) ($data['email'] ?? '')));
        $subdomain = $this->resolveSubdomain($hostSubdomain, $data['subdomain'] ?? null);

        if ($email === '') {
            throw Violation::exception('email', 'This value should not be blank.');
        }

        $instance = $this->instanceRepository->findBySubdomain($subdomain);
        if ($instance === null) {
            $this->logger->info('Access request for an unknown instance ignored.', ['subdomain' => $subdomain]);

            return;
        }

        $instanceId = (string) $instance->getId();
        $now        = new \DateTimeImmutable();

        if ($this->accessRequestRepository->hasPendingSince($instanceId, $email, $now->modify(self::DEDUPLICATION_WINDOW))) {
            $this->logger->info('Repeated access request ignored.', ['instanceId' => $instanceId]);

            return;
        }

        if ($this->accessRequestRepository->countPending($instanceId, $now->modify(self::DEDUPLICATION_WINDOW)) >= self::DAILY_LIMIT_PER_INSTANCE) {
            $this->logger->warning('Daily access request limit of the instance reached; request ignored.', ['instanceId' => $instanceId]);

            return;
        }

        // SEC-13: the notification channel must not carry attacker-chosen links to administrators.
        $firstName = $this->optional($data['firstName'] ?? null, 100);
        $lastName  = $this->optional($data['lastName'] ?? null, 100);
        $message   = $this->optional($data['message'] ?? null, 500);

        $this->accessRequestRepository->save(new AccessRequest(
            Uuid::v4()->toRfc4122(),
            $instanceId,
            $email,
            $firstName,
            $lastName,
            $message,
            $this->requestIdStorage->get(),
            $now,
        ));

        $published = $this->notificationGateway->sendRequestAccess([
            'email'     => $email,
            'firstName' => $firstName ?? '',
            'lastName'  => $lastName ?? '',
            'message'   => $message ?? '',
        ], $this->findInstanceAdministrators($instanceId));

        if (!$published) {
            // The request is stored and counted for the administrators; the caller still gets 202.
            $this->logger->error('Access request stored but the notification could not be published.', ['instanceId' => $instanceId]);
        }
    }

    /** Pending requests of the last 30 days in the instance (badge for administrators). */
    public function countPending(string $instanceId): int
    {
        return $this->accessRequestRepository->countPending($instanceId, (new \DateTimeImmutable())->modify(self::COUNT_WINDOW));
    }

    /**
     * @throws ValidationFailedException
     */
    private function resolveSubdomain(?string $hostSubdomain, mixed $payloadSubdomain): string
    {
        $host = strtolower(trim((string) $hostSubdomain));
        if ($host !== '' && !in_array($host, self::RESERVED_SUBDOMAINS, true)) {
            return $host;
        }

        $field = strtolower(trim((string) $payloadSubdomain));
        if ($field === '') {
            throw Violation::exception('subdomain', 'The workspace (subdomain) is required on this host.');
        }

        return $field;
    }

    /**
     * Active members of the instance allowed to manage users, notified in its context.
     *
     * @return list<array{id: string, email: string, instanceId: string}>
     */
    private function findInstanceAdministrators(string $instanceId): array
    {
        $recipients = [];
        foreach ($this->userRepository->findActiveMembers($instanceId) as $user) {
            if ($this->isAdministrator($user)) {
                $recipients[] = [
                    'id'         => (string) $user->getId(),
                    'email'      => (string) $user->getEmail(),
                    'instanceId' => $instanceId,
                ];
            }
        }

        return $recipients;
    }

    private function isAdministrator(User $user): bool
    {
        foreach (self::ADMIN_PERMISSIONS as $permission) {
            if ($this->permissionService->userHasPermission($user, $permission)) {
                return true;
            }
        }

        return false;
    }

    /** Trims, removes URLs (SEC-13) and cuts to $maxLength characters. */
    private function optional(mixed $value, int $maxLength): ?string
    {
        $value = trim((string) $value);
        $value = (string) preg_replace('~(?:https?|ftp)://\S+|\bwww\.\S+~iu', '[link]', $value);
        $value = trim(mb_substr($value, 0, $maxLength));

        return $value === '' ? null : $value;
    }
}
