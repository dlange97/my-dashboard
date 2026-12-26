<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Message;

use Symfony\Component\Uid\Uuid;

/**
 * Someone requested access to the application; administrators are notified (contract K5).
 *
 * Replaces RequestAccessNotificationMessage. Each recipient carries the instance the
 * notification belongs to (the recipient's primary instance).
 */
final readonly class AccessRequested implements IntegrationEvent
{
    public string $messageId;
    public \DateTimeImmutable $occurredAt;

    /**
     * @param array{email: string, firstName: string, lastName: string, message: string} $requester
     * @param list<array{id: string, email: string, instanceId: string|null}> $recipients
     */
    public function __construct(
        public array $requester,
        public array $recipients,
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
