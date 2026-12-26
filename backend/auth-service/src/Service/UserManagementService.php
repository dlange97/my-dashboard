<?php

declare(strict_types=1);

namespace App\Service;

use Symfony\Component\Validator\Exception\ValidationFailedException;
use MyDashboard\Shared\Validation\Violation;
use App\Entity\User;
use App\Repository\RefreshTokenRepository;
use App\Repository\UserInviteRepository;
use App\Repository\UserRepository;
use App\Security\PermissionService;
use App\Service\Locale\LanguagePolicy;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\HttpKernel\Exception\ConflictHttpException;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Validator\Validator\ValidatorInterface;

final class UserManagementService
{
    public function __construct(
        private readonly UserRepository $userRepository,
        private readonly PermissionService $permissionService,
        private readonly ValidatorInterface $validator,
        private readonly EntityManagerInterface $em,
        private readonly LanguagePolicy $languagePolicy,
        private readonly RefreshTokenRepository $refreshTokenRepository,
        private readonly UserInviteRepository $inviteRepository,
        private readonly UserDeactivationRelay $deactivations,
    ) {
    }

    /**
     * A user of the given instance (K4). Users of other instances are reported as not found.
     */
    public function findOrFail(string $id, string $instanceId): User
    {
        $user = $this->userRepository->findById($id);
        if (!$user || !in_array($instanceId, $user->getInstanceIds(), true)) {
            throw new NotFoundHttpException('User not found.');
        }

        return $user;
    }

    /**
     * @param array<string, mixed> $data
     * @throws ConflictHttpException|ValidationFailedException
     */
    public function updateUser(User $user, array $data): User
    {
        if (array_key_exists('email', $data)) {
            $email = trim((string) $data['email']);
            if ($email === '') {
                throw Violation::exception('email', 'Email cannot be empty.');
            }

            $existing = $this->userRepository->findByEmail($email);
            if ($existing && $existing->getId() !== $user->getId()) {
                throw new ConflictHttpException('An account with this email already exists.');
            }

            $user->setEmail($email);
        }

        if (array_key_exists('firstName', $data)) {
            $user->setFirstName($data['firstName'] !== null ? trim((string) $data['firstName']) : null);
        }

        if (array_key_exists('lastName', $data)) {
            $user->setLastName($data['lastName'] !== null ? trim((string) $data['lastName']) : null);
        }

        if (array_key_exists('role', $data)) {
            $role = (string) $data['role'];
            if (!$this->permissionService->isRoleSupported($role)) {
                throw Violation::exception('role', 'Unsupported role.', $role);
            }
            $user->replaceAssignableRole($role);
        }

        if (array_key_exists('language', $data)) {
            $lang = $this->languagePolicy->normalizeOrFail($data['language']);
            $user->setLanguage($lang);
        }

        $this->validateEntity($user);
        $this->em->flush();

        return $user;
    }

    /**
     * @throws ValidationFailedException
     */
    public function assignRole(User $user, string $role): User
    {
        if (!$this->permissionService->isRoleSupported($role)) {
            throw Violation::exception('role', 'Unsupported role.', $role);
        }

        $user->replaceAssignableRole($role);
        $this->em->flush();

        return $user;
    }

    /**
     * @throws ConflictHttpException
     */
    public function softDelete(User $user, User $currentUser): void
    {
        if ($currentUser->getId() === $user->getId()) {
            throw new ConflictHttpException('You cannot deactivate your own account.');
        }

        $user->setStatus(User::STATUS_INACTIVE);
        // SEC-14: no pending invitation and no live session may outlive the deactivation.
        $this->inviteRepository->revokeAllPending((string) $user->getId());
        $this->refreshTokenRepository->revokeAllForUser($user, new \DateTimeImmutable());
        // K33 / SR-L19, L2-04: the UserDeactivated outbox row is written by the same flush (transaction) as the status
        // change, then sent right after the commit; if the broker is down, auth-scheduler retries it until it is
        // accepted. A failed publish never undoes nor fails the deactivation (refresh is already refused).
        $row = $this->deactivations->enqueue($user);
        $this->em->flush();
        $this->deactivations->send($row);
    }

    private function validateEntity(User $user): void
    {
        $errors = $this->validator->validate($user);
        if (count($errors) > 0) {
            throw new ValidationFailedException($user, $errors);
        }
    }
}
