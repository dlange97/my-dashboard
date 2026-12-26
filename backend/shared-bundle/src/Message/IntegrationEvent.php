<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Message;

/**
 * Domain event published between services over Messenger (contract K5).
 *
 * Every event carries a unique messageId (UUID) used by consumers for idempotency
 * and the moment the fact occurred. Events are named in the past tense.
 */
interface IntegrationEvent
{
    public function getMessageId(): string;

    public function getOccurredAt(): \DateTimeImmutable;
}
