<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Live\Publisher;

use MyDashboard\Shared\Live\LiveEnvelope;
use MyDashboard\Shared\Live\LiveTopic;
use MyDashboard\Shared\Message\LiveChange;
use Psr\Log\LoggerInterface;
use Symfony\Component\Messenger\MessageBusInterface;
use Symfony\Component\Messenger\Stamp\DelayStamp;

/**
 * live-publisher: LiveChange -> hub (L2, D-L2, SR-L08, SR-L12...SR-L17). Registered ONLY in the service that runs
 * live-publisher; the other services just route LiveChange to the `live` transport.
 *
 * - Validates again (the queue is not trusted more than the producer): exact allowlisted topics, closed envelope.
 * - The actor's topics get the envelope with `originId`, every other topic without (two updates, D-L11).
 * - Every update is private. Bodies stay below the hub's max_request_body_size (4 KiB): topics are split.
 * - 250 ms window: an update with an older version than the one already published for the same resource in the
 *   last 250 ms is skipped (SR-L17).
 * - Failure: retried by re-dispatching with a delay of 1 s, 2 s, 4 s (3 retries), then dropped and logged; never sent
 *   to the failure transport (SR-L13: the event is only a hint).
 */
final class LiveChangeHandler
{
    public const MAX_RETRIES = 3;
    public const WINDOW_MS = 250;
    private const MAX_BODY = 3500;

    /** @var array<string, array{version: int, at: float}> */
    private array $published = [];

    public function __construct(
        private readonly HubClient $hub,
        private readonly MessageBusInterface $bus,
        private readonly LoggerInterface $logger,
    ) {
    }

    public function __invoke(LiveChange $change): void
    {
        if (!$this->isValid($change)) {
            $this->logger->warning('live_publish_rejected', ['event' => 'live_publish_rejected', 'messageId' => $change->messageId]);

            return;
        }
        if ($this->isStale($change->envelope)) {
            return;
        }

        try {
            $plain = array_values(array_diff($change->topics, $change->originTopics));
            $eventId = (string) $change->envelope['eventId'];
            if ($change->originTopics !== [] && $change->originId !== null) {
                $this->send($change->originTopics, LiveEnvelope::encode(LiveEnvelope::withOrigin($change->envelope, $change->originId)), $eventId . '-o');
            } else {
                $plain = $change->topics;
            }
            $this->send($plain, LiveEnvelope::encode($change->envelope), $eventId);
            $this->remember($change->envelope);
        } catch (\Throwable $e) {
            $this->retryOrDrop($change, $e);
        }
    }

    /** @param list<string> $topics */
    private function send(array $topics, string $data, string $eventId): void
    {
        $fixed = strlen('data=' . rawurlencode($data) . '&id=' . rawurlencode('urn:uuid:' . $eventId) . '&private=on');
        $batch = [];
        $size = $fixed;
        $part = 0;
        foreach ($topics as $topic) {
            $length = strlen('topic=' . rawurlencode($topic)) + 1;
            if ($batch !== [] && $size + $length > self::MAX_BODY) {
                $this->hub->publish($batch, $data, 'urn:uuid:' . $eventId . '-' . ++$part);
                $batch = [];
                $size = $fixed;
            }
            $batch[] = $topic;
            $size += $length;
        }
        if ($batch !== []) {
            $this->hub->publish($batch, $data, 'urn:uuid:' . $eventId . ($part > 0 ? '-' . ++$part : ''));
        }
    }

    private function retryOrDrop(LiveChange $change, \Throwable $e): void
    {
        if ($change->attempt >= self::MAX_RETRIES) {
            $this->logger->warning('live_publish_dropped', ['event' => 'live_publish_dropped', 'messageId' => $change->messageId, 'error' => $e::class]);

            return;
        }
        try {
            $this->bus->dispatch($change->withAttempt($change->attempt + 1), [new DelayStamp(1000 * (2 ** $change->attempt))]);
        } catch (\Throwable $retry) {
            $this->logger->warning('live_publish_dropped', ['event' => 'live_publish_dropped', 'messageId' => $change->messageId, 'error' => $retry::class]);
        }
    }

    private function isValid(LiveChange $change): bool
    {
        if ($change->topics === [] || count($change->topics) > LiveChange::MAX_TOPICS) {
            return false;
        }
        foreach ($change->topics as $topic) {
            if (!is_string($topic) || !LiveTopic::isValid($topic)) {
                return false;
            }
        }
        if (array_diff($change->originTopics, $change->topics) !== []) {
            return false;
        }
        if ($change->originId !== null && !LiveEnvelope::isValidOrigin($change->originId)) {
            return false;
        }
        try {
            LiveEnvelope::assertValid($change->envelope);
        } catch (\InvalidArgumentException) {
            return false;
        }

        return !array_key_exists('originId', $change->envelope);
    }

    /** @param array<string, mixed> $envelope */
    private function isStale(array $envelope): bool
    {
        $key = $this->key($envelope);
        if ($key === null || !isset($this->published[$key])) {
            return false;
        }
        $last = $this->published[$key];

        return (microtime(true) - $last['at']) * 1000 < self::WINDOW_MS && $envelope['version'] < $last['version'];
    }

    /** @param array<string, mixed> $envelope */
    private function remember(array $envelope): void
    {
        $key = $this->key($envelope);
        if ($key === null) {
            return;
        }
        $now = microtime(true);
        if (count($this->published) > 1000) {
            $this->published = array_filter($this->published, static fn (array $p): bool => ($now - $p['at']) * 1000 < self::WINDOW_MS);
        }
        $this->published[$key] = ['version' => (int) $envelope['version'], 'at' => $now];
    }

    /** @param array<string, mixed> $envelope */
    private function key(array $envelope): ?string
    {
        if (!is_int($envelope['version'] ?? null) || !is_string($envelope['resourceId'] ?? null)) {
            return null;
        }

        return $envelope['event'] . '|' . $envelope['resourceType'] . '|' . $envelope['resourceId'];
    }
}
