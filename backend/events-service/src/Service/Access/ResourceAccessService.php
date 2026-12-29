<?php

declare(strict_types=1);

namespace App\Service\Access;

use MyDashboard\Shared\Sharing\ShareTargetVerifierInterface;
use MyDashboard\Shared\Validation\Violation;
use Symfony\Component\HttpKernel\Exception\AccessDeniedHttpException;

final class ResourceAccessService
{
    private const MAX_RECIPIENTS = 50;

    public function __construct(private readonly ShareTargetVerifierInterface $shareTargetVerifier)
    {
    }

    public function assertOwner(string $resourceOwnerId, string $ownerId, string $message): void
    {
        if ($resourceOwnerId !== $ownerId) {
            throw new AccessDeniedHttpException($message);
        }
    }

    /** @param list<string> $sharedWithUserIds */
    public function assertAccessible(string $resourceOwnerId, array $sharedWithUserIds, string $userId, string $message): void
    {
        if ($resourceOwnerId === $userId) {
            return;
        }

        if (in_array($userId, $sharedWithUserIds, true)) {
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
     *
     * @param list<string> $sharedWithUserIds
     */
    public function normalizeShareTarget(
        string $resourceOwnerId,
        array $sharedWithUserIds,
        ?string $resourceInstanceId,
        string $userId,
        string $ownerMessage,
    ): ?string {
        $normalizedUserId = trim($userId);
        if ($normalizedUserId === '') {
            throw Violation::exception('userId', 'User ID cannot be empty.');
        }

        if ($resourceOwnerId === $normalizedUserId) {
            throw Violation::exception('userId', $ownerMessage, $normalizedUserId);
        }

        if (in_array($normalizedUserId, $sharedWithUserIds, true)) {
            return null;
        }

        if (count($sharedWithUserIds) >= self::MAX_RECIPIENTS) {
            throw Violation::exception('userId', sprintf('A resource can be shared with at most %d users.', self::MAX_RECIPIENTS));
        }

        $this->shareTargetVerifier->assertCanReceive($normalizedUserId, $resourceInstanceId);

        return $normalizedUserId;
    }
}
