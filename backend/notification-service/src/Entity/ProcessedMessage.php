<?php

declare(strict_types=1);

namespace App\Entity;

use Doctrine\ORM\Mapping as ORM;

/**
 * Idempotency marker of a consumed integration event (contract K5): one row per messageId.
 * Written via DBAL by IdempotentMessageProcessor in the same transaction as the notifications.
 */
#[ORM\Entity]
#[ORM\Table(name: 'processed_message')]
#[ORM\Index(name: 'idx_processed_message_processed_at', columns: ['processed_at'])]
class ProcessedMessage
{
    #[ORM\Id]
    #[ORM\Column(name: 'message_id', type: 'string', length: 36)]
    private string $messageId;

    #[ORM\Column(name: 'message_type', type: 'string', length: 100)]
    private string $messageType;

    #[ORM\Column(name: 'processed_at', type: 'datetime_immutable')]
    private \DateTimeImmutable $processedAt;

    public function __construct(string $messageId, string $messageType, \DateTimeImmutable $processedAt)
    {
        $this->messageId = $messageId;
        $this->messageType = $messageType;
        $this->processedAt = $processedAt;
    }

    public function getMessageId(): string
    {
        return $this->messageId;
    }

    public function getMessageType(): string
    {
        return $this->messageType;
    }

    public function getProcessedAt(): \DateTimeImmutable
    {
        return $this->processedAt;
    }
}
