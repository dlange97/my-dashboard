<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Message;

use Symfony\Component\Uid\Uuid;

/**
 * A user account was created by invitation and the invitee has to set a password (contract K5).
 */
final readonly class UserInvited implements IntegrationEvent
{
    public string $messageId;
    public \DateTimeImmutable $occurredAt;

    /**
     * @param array{userId: string, email: string, firstName: string, lastName: string} $invitedBy
     */
    public function __construct(
        public string $recipientUserId,
        public string $recipientEmail,
        public string $inviteReference,
        public string $inviteLink,
        public array $invitedBy,
        public ?string $instanceId,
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
