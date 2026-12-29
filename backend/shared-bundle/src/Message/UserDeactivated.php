<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Message;

use Symfony\Component\Uid\Uuid;

/**
 * K33 / SR-L19: an account was deactivated at `$at`. Published by auth-service on the `user_events` fanout exchange;
 * every service that verifies access JWTs keeps the user in its `revoked_user` table and refuses any access JWT of
 * that user issued at or before `$at` (401). Carries no e-mail or name.
 */
final readonly class UserDeactivated implements IntegrationEvent
{
    public string $messageId;
    public \DateTimeImmutable $occurredAt;

    public function __construct(
        public string $userId,
        public int $at,
        ?string $messageId = null,
        ?\DateTimeImmutable $occurredAt = null,
    ) {
        $this->messageId = $messageId ?? Uuid::v7()->toRfc4122();
        $this->occurredAt = $occurredAt ?? new \DateTimeImmutable();
    }

    public function getMessageId(): string
    {
        return $this->messageId;
    }

    public function getOccurredAt(): \DateTimeImmutable
    {
        return $this->occurredAt;
    }
}
