<?php

declare(strict_types=1);

namespace App\Service;

use MyDashboard\Shared\Sharing\ShareTargetVerifierInterface;
use MyDashboard\Shared\Validation\Violation;
use App\Entity\ShareableResourceInterface;
use Symfony\Component\HttpKernel\Exception\AccessDeniedHttpException;

final class SharedResourceAccessService
{
    private const MAX_RECIPIENTS = 50;

    public function __construct(private readonly ShareTargetVerifierInterface $shareTargetVerifier)
    {
    }

    public function assertOwner(ShareableResourceInterface $resource, string $ownerId, string $message): void
    {
        if ($resource->getOwnerId() !== $ownerId) {
            throw new AccessDeniedHttpException($message);
        }
    }

    public function assertAccessible(ShareableResourceInterface $resource, string $userId, string $message): void
    {
        if ($resource->getOwnerId() === $userId) {
            return;
        }

        if (in_array($userId, $resource->getSharedWithUserIds(), true)) {
            return;
        }

        throw new AccessDeniedHttpException($message);
    }

    /**
     * Validates a NEW share recipient and returns the normalized user ID, or null when the user already has the
     * share (idempotent no-op: nothing is written and no ResourceShared is published again).
     *
     * SR-C21 / SEC-15: the recipient must be an active member of the resource's instance (checked in auth-service,
     * fail closed). Unknown, inactive and other-instance users get the same 422 `share_target_invalid`.
     */
    public function normalizeShareTarget(ShareableResourceInterface $resource, string $userId, string $ownerMessage): ?string
    {
        $normalizedUserId = trim($userId);
        if ($normalizedUserId === '') {
            throw Violation::exception('userId', 'User ID cannot be empty.');
        }

        if ($resource->getOwnerId() === $normalizedUserId) {
            throw Violation::exception('userId', $ownerMessage, $normalizedUserId);
        }

        if (in_array($normalizedUserId, $resource->getSharedWithUserIds(), true)) {
            return null;
        }

        // SEC-15: a resource is shared with a bounded number of people.
        if (count($resource->getSharedWithUserIds()) >= self::MAX_RECIPIENTS) {
            throw Violation::exception('userId', sprintf('A resource can be shared with at most %d users.', self::MAX_RECIPIENTS));
        }

        $this->shareTargetVerifier->assertCanReceive($normalizedUserId, $resource->getInstanceId());

        return $normalizedUserId;
    }
}
