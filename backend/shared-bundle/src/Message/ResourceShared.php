<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Message;

use Symfony\Component\Uid\Uuid;

/**
 * A resource (note, todo, shopping list, event, checklist template) was shared with another user (contract K5).
 */
final readonly class ResourceShared implements IntegrationEvent
{
    public const TYPE_NOTE = 'note';
    public const TYPE_TODO = 'todo';
    public const TYPE_SHOPPING_LIST = 'shopping-list';
    public const TYPE_EVENT = 'event';
    public const TYPE_CHECKLIST = 'checklist';

    public string $messageId;
    public \DateTimeImmutable $occurredAt;

    public function __construct(
        public string $resourceType,
        public string $resourceId,
        public string $resourceName,
        public string $recipientUserId,
        public string $sharedByUserId,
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
