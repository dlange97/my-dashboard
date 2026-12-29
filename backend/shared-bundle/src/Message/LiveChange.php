<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Message;

use Symfony\Component\Uid\Uuid;

/**
 * One live update for the hub (L2, D-L2, SR-L12). Sent by the service that owns the resource, after the commit, to the
 * AMQP exchange `live`; consumed ONLY by live-publisher, which alone holds the publisher key.
 *
 * - `envelope`: the closed envelope (LiveEnvelope), never business data;
 * - `topics`: exact hub topics of the recipients (LiveTopic), at most MAX_TOPICS;
 * - `originTopics` + `originId`: the actor's own topics, which get the envelope WITH `originId` (SR-L16, D-L11);
 *   every other topic gets it without;
 * - `attempt`: publisher-side retry counter (SR-L13).
 */
final readonly class LiveChange
{
    public const MAX_TOPICS = 100;

    public string $messageId;

    /**
     * @param array<string, mixed> $envelope
     * @param list<string>         $topics
     * @param list<string>         $originTopics
     */
    public function __construct(
        public array $envelope,
        public array $topics,
        public array $originTopics = [],
        public ?string $originId = null,
        public int $attempt = 0,
        ?string $messageId = null,
    ) {
        $this->messageId = $messageId ?? Uuid::v7()->toRfc4122();
    }

    public function withAttempt(int $attempt): self
    {
        return new self($this->envelope, $this->topics, $this->originTopics, $this->originId, $attempt, $this->messageId);
    }
}
