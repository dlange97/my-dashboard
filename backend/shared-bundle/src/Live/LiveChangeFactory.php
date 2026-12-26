<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Live;

use MyDashboard\Shared\Message\LiveChange;

/**
 * Turns "event X of resource R for users U" into LiveChange messages (SR-L09, SR-L15, SR-L16, SR-L17).
 *
 * - Instance events (E1-E8) go to `/i/{instance}/u/{user}` of each recipient, account events (E9-E12) to `/u/{user}`,
 *   E13 to the permission topic; never an instance-wide topic.
 * - `actorId` only for E1-E5 and only when the actor is a participant of the resource (K30).
 * - `originId` only on the actor's own topics: the actor's copy and everybody else's copy are separate messages.
 * - Coalescing per batch (one commit): one message per (event, resource); a recipient with more than BULK_THRESHOLD
 *   resources of one type in the batch gets ONE E2 with `resourceId: null` (refetch the view) instead.
 */
final readonly class LiveChangeFactory
{
    public const BULK_THRESHOLD = 50;

    public function __construct(private LiveRequestContext $context)
    {
    }

    /**
     * @param list<array{event: LiveEvent, resource: LiveResource, recipients: list<string>}> $records
     *
     * @return list<LiveChange>
     */
    public function forResources(array $records): array
    {
        $records = $this->coalesce($records);

        // Per recipient and type: how many distinct resources in this batch (E1-E4 only; access changes stay single).
        $counts = [];
        foreach ($records as $record) {
            if ($this->isBulkable($record['event'])) {
                foreach ($record['recipients'] as $userId) {
                    $key = $userId . '|' . $record['resource']->type . '|' . $record['resource']->instanceId;
                    $counts[$key][(string) $record['resource']->id] = true;
                }
            }
        }
        $bulk = [];
        foreach ($counts as $key => $ids) {
            if (count($ids) > self::BULK_THRESHOLD) {
                $bulk[$key] = true;
            }
        }

        $actorId = $this->context->actorId();
        $originId = $this->context->originId();
        $changes = [];
        $bulkSent = [];
        foreach ($records as $record) {
            $resource = $record['resource'];
            $recipients = $record['recipients'];
            if ($this->isBulkable($record['event']) && $bulk !== []) {
                $single = [];
                foreach ($recipients as $userId) {
                    $key = $userId . '|' . $resource->type . '|' . $resource->instanceId;
                    if (!isset($bulk[$key])) {
                        $single[] = $userId;
                    } elseif (!isset($bulkSent[$key])) {
                        $bulkSent[$key] = true;
                        $envelope = LiveEnvelope::create(LiveEvent::ResourceUpdated, $resource->type, null, null, $resource->instanceId);
                        array_push($changes, ...$this->split($envelope, [$this->instanceTopic($resource, $userId)], $userId === $actorId ? [$this->instanceTopic($resource, $userId)] : [], $originId));
                    }
                }
                $recipients = $single;
            }
            if ($recipients === []) {
                continue;
            }

            $actor = $actorId !== null && in_array($actorId, $resource->participants(), true) ? $actorId : null;
            $envelope = LiveEnvelope::create($record['event'], $resource->type, $resource->id, $resource->version, $resource->instanceId, $actor);
            $topics = array_map(fn (string $userId): string => $this->instanceTopic($resource, $userId), $recipients);
            $originTopics = $actorId !== null && in_array($actorId, $recipients, true) ? [$this->instanceTopic($resource, $actorId)] : [];
            array_push($changes, ...$this->split($envelope, $topics, $originTopics, $originId));
        }

        return $changes;
    }

    /**
     * Account events (E9-E12) on `/u/{user}`.
     *
     * @param list<string> $userIds
     *
     * @return list<LiveChange>
     */
    public function forUsers(LiveEvent $event, string $resourceType, array $userIds): array
    {
        $userIds = LiveResource::ids($userIds);
        if ($userIds === []) {
            return [];
        }
        $envelope = LiveEnvelope::create($event, $resourceType, null, null, null);
        $topics = array_map(LiveTopic::user(...), $userIds);
        $actorId = $this->context->actorId();
        $origin = $actorId !== null && in_array($actorId, $userIds, true) ? [LiveTopic::user($actorId)] : [];

        return $this->split($envelope, $topics, $origin, $this->context->originId());
    }

    /**
     * Instance event for some users without a resource id (E7 for checklist participants, E8 for an inbox).
     *
     * @param list<string> $userIds
     *
     * @return list<LiveChange>
     */
    public function forInstanceUsers(LiveEvent $event, string $resourceType, string $instanceId, array $userIds, ?int $unreadCount = null): array
    {
        $userIds = LiveResource::ids($userIds);
        if ($userIds === [] || !LiveTopic::isValidId($instanceId)) {
            return [];
        }
        $envelope = LiveEnvelope::create($event, $resourceType, null, null, $instanceId, null, $unreadCount);
        $topics = array_map(static fn (string $u): string => LiveTopic::instanceUser($instanceId, $u), $userIds);
        $actorId = $this->context->actorId();
        $origin = $actorId !== null && in_array($actorId, $userIds, true) ? [LiveTopic::instanceUser($instanceId, $actorId)] : [];

        return $this->split($envelope, $topics, $origin, $this->context->originId());
    }

    /**
     * E13 on the K34 permission topic of one instance.
     *
     * @return list<LiveChange>
     */
    public function forPermission(string $resourceType, string $instanceId, string $permission): array
    {
        if (!LiveTopic::isValidId($instanceId)) {
            return [];
        }
        $envelope = LiveEnvelope::create(LiveEvent::InstanceDirectoryChanged, $resourceType, null, null, $instanceId);

        return [new LiveChange($envelope, [LiveTopic::permission($instanceId, $permission)])];
    }

    /**
     * One message per batch of at most LiveChange::MAX_TOPICS topics.
     *
     * @param array<string, mixed> $envelope
     * @param list<string>         $topics
     * @param list<string>         $originTopics
     *
     * @return list<LiveChange>
     */
    private function split(array $envelope, array $topics, array $originTopics, ?string $originId): array
    {
        $topics = array_values(array_unique($topics));
        $originTopics = $originId !== null ? array_values(array_intersect($originTopics, $topics)) : [];
        $changes = [];
        foreach (array_chunk($topics, LiveChange::MAX_TOPICS) as $chunk) {
            $origin = array_values(array_intersect($originTopics, $chunk));
            $changes[] = new LiveChange($envelope, $chunk, $origin, $origin !== [] ? $originId : null);
        }

        return $changes;
    }

    private function instanceTopic(LiveResource $resource, string $userId): string
    {
        return LiveTopic::instanceUser((string) $resource->instanceId, $userId);
    }

    private function isBulkable(LiveEvent $event): bool
    {
        return in_array($event, [LiveEvent::ResourceCreated, LiveEvent::ResourceUpdated, LiveEvent::ResourceDeleted, LiveEvent::ResourceRestored], true);
    }

    /**
     * One record per (resource, recipient): the strongest event wins (E3/E4 over E1 over E2), access events stay.
     *
     * @param list<array{event: LiveEvent, resource: LiveResource, recipients: list<string>}> $records
     *
     * @return list<array{event: LiveEvent, resource: LiveResource, recipients: list<string>}>
     */
    private function coalesce(array $records): array
    {
        $rank = static fn (LiveEvent $e): int => match ($e) {
            LiveEvent::ResourceDeleted, LiveEvent::ResourceRestored => 3,
            LiveEvent::ResourceCreated => 2,
            default => 1,
        };
        $byResource = [];
        $out = [];
        foreach ($records as $record) {
            if ($record['resource']->instanceId === null || !LiveTopic::isValidId($record['resource']->instanceId)) {
                continue;
            }
            if (!$this->isBulkable($record['event'])) {
                $out[] = $record;
                continue;
            }
            $key = $record['resource']->type . '|' . $record['resource']->id;
            if (!isset($byResource[$key]) || $rank($record['event']) >= $rank($byResource[$key]['event'])) {
                $previous = $byResource[$key]['recipients'] ?? [];
                $byResource[$key] = $record;
                $byResource[$key]['recipients'] = array_values(array_unique(array_merge($previous, $record['recipients'])));
            } else {
                $byResource[$key]['recipients'] = array_values(array_unique(array_merge($byResource[$key]['recipients'], $record['recipients'])));
            }
        }

        // Access-revoked users must not get the other copy of the same resource in this batch.
        foreach ($out as $record) {
            if ($record['event'] !== LiveEvent::ResourceAccessRevoked) {
                continue;
            }
            $key = $record['resource']->type . '|' . $record['resource']->id;
            if (isset($byResource[$key])) {
                $byResource[$key]['recipients'] = array_values(array_diff($byResource[$key]['recipients'], $record['recipients']));
            }
        }

        return array_merge(array_values($byResource), $out);
    }
}
