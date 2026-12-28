<?php

declare(strict_types=1);

namespace App\Message;

use MyDashboard\Shared\Message\IntegrationEvent;
use Symfony\Component\Uid\Uuid;

/** A check of one topic was booked. Carries the run id only (SR-T09): the worker reads everything else from the database. */
final readonly class TrackingRunRequested implements IntegrationEvent
{
    public string $messageId;
    public \DateTimeImmutable $occurredAt;

    public function __construct(
        public string $runId,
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
