<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Live;

use Symfony\Component\Uid\Uuid;

/**
 * The closed envelope of a live update (SR-L15, SR-L16, SR-L49). No business data: no titles, contents, names,
 * e-mails, no sync-core deviceId. Fields:
 *   v, eventId (UUIDv7), event, resourceType, resourceId|null, version|null, instanceId|null, actorId|null,
 *   occurredAt (UTC, whole seconds), unreadCount (E8 only), originId (added by the publisher on the actor's topics only).
 * At most 512 bytes of JSON; anything outside the schema is refused here and again in the publisher.
 */
final class LiveEnvelope
{
    public const VERSION = 1;
    public const MAX_BYTES = 512;

    public const TYPE_TODO = 'todo';
    public const TYPE_NOTE = 'note';
    public const TYPE_SHOPPING_LIST = 'shopping-list';
    public const TYPE_CHECKLIST = 'checklist';
    public const TYPE_EVENT = 'event';
    public const TYPE_MAP_POINT = 'map-point';
    public const TYPE_ROUTE = 'route';
    public const TYPE_INBOX = 'inbox';
    public const TYPE_PROFILE = 'profile';
    public const TYPE_PERMISSIONS = 'permissions';
    public const TYPE_MEMBERSHIP = 'membership';
    public const TYPE_ACCOUNT = 'account';
    public const TYPE_USERS = 'users';
    public const TYPE_ACCESS_REQUESTS = 'access-requests';

    public const RESOURCE_TYPES = [
        self::TYPE_TODO, self::TYPE_NOTE, self::TYPE_SHOPPING_LIST, self::TYPE_CHECKLIST, self::TYPE_EVENT,
        self::TYPE_MAP_POINT, self::TYPE_ROUTE, self::TYPE_INBOX, self::TYPE_PROFILE, self::TYPE_PERMISSIONS,
        self::TYPE_MEMBERSHIP, self::TYPE_ACCOUNT, self::TYPE_USERS, self::TYPE_ACCESS_REQUESTS,
    ];

    /** SR-L16: random per tab / process, validated; an invalid value is dropped, never an error. */
    public const ORIGIN_PATTERN = '~\A[A-Za-z0-9-]{8,36}\z~';

    private const KEYS = ['v', 'eventId', 'event', 'resourceType', 'resourceId', 'version', 'instanceId', 'actorId', 'occurredAt', 'unreadCount', 'originId'];

    /** @return array<string, mixed> */
    public static function create(
        LiveEvent $event,
        string $resourceType,
        ?string $resourceId,
        ?int $version,
        ?string $instanceId,
        ?string $actorId = null,
        ?int $unreadCount = null,
        ?\DateTimeImmutable $occurredAt = null,
    ): array {
        if (!$event->carriesResource()) {
            $resourceId = null;
            $version = null;
        }
        if (!$event->carriesActor()) {
            $actorId = null;
        }
        if ($event !== LiveEvent::InboxChanged) {
            $unreadCount = null;
        }

        $envelope = [
            'v' => self::VERSION,
            'eventId' => Uuid::v7()->toRfc4122(),
            'event' => $event->value,
            'resourceType' => $resourceType,
            'resourceId' => $resourceId,
            'version' => $version,
            'instanceId' => $instanceId,
            'actorId' => $actorId,
            'occurredAt' => ($occurredAt ?? new \DateTimeImmutable())->setTimezone(new \DateTimeZone('UTC'))->format('Y-m-d\TH:i:s\Z'),
        ];
        if ($unreadCount !== null) {
            $envelope['unreadCount'] = $unreadCount;
        }
        self::assertValid($envelope);

        return $envelope;
    }

    /**
     * @param array<string, mixed> $envelope
     *
     * @return array<string, mixed>
     */
    public static function withOrigin(array $envelope, string $originId): array
    {
        $envelope['originId'] = $originId;
        self::assertValid($envelope);

        return $envelope;
    }

    public static function isValidOrigin(?string $originId): bool
    {
        return is_string($originId) && preg_match(self::ORIGIN_PATTERN, $originId) === 1;
    }

    /**
     * @param array<string, mixed> $envelope
     *
     * @throws \InvalidArgumentException
     */
    public static function assertValid(array $envelope): void
    {
        $fail = static fn (string $why): \InvalidArgumentException => new \InvalidArgumentException('Invalid live envelope: ' . $why);
        $id = static fn (mixed $v): bool => is_string($v) && LiveTopic::isValidId($v);

        if (array_diff(array_keys($envelope), self::KEYS) !== []) {
            throw $fail('unknown field');
        }
        if (($envelope['v'] ?? null) !== self::VERSION) {
            throw $fail('v');
        }
        if (!is_string($envelope['eventId'] ?? null) || !Uuid::isValid($envelope['eventId'])) {
            throw $fail('eventId');
        }
        $event = is_string($envelope['event'] ?? null) ? LiveEvent::tryFrom($envelope['event']) : null;
        if ($event === null) {
            throw $fail('event');
        }
        if (!in_array($envelope['resourceType'] ?? null, self::RESOURCE_TYPES, true)) {
            throw $fail('resourceType');
        }
        foreach (['resourceId', 'instanceId', 'actorId'] as $key) {
            if (!array_key_exists($key, $envelope) || ($envelope[$key] !== null && !$id($envelope[$key]))) {
                throw $fail($key);
            }
        }
        if (!array_key_exists('version', $envelope) || ($envelope['version'] !== null && (!is_int($envelope['version']) || $envelope['version'] < 1))) {
            throw $fail('version');
        }
        if (!$event->carriesResource() && ($envelope['resourceId'] !== null || $envelope['version'] !== null)) {
            throw $fail('E7 carries no resource');
        }
        if (!$event->carriesActor() && $envelope['actorId'] !== null) {
            throw $fail('actorId outside E1-E5');
        }
        if (!is_string($envelope['occurredAt'] ?? null) || preg_match('/\A\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ\z/', $envelope['occurredAt']) !== 1) {
            throw $fail('occurredAt');
        }
        $unread = $envelope['unreadCount'] ?? null;
        $unreadOk = !array_key_exists('unreadCount', $envelope)
            || ($event === LiveEvent::InboxChanged && is_int($unread) && $unread >= 0);
        if (!$unreadOk) {
            throw $fail('unreadCount');
        }
        if (array_key_exists('originId', $envelope) && !self::isValidOrigin($envelope['originId'])) {
            throw $fail('originId');
        }
        if (strlen(self::encode($envelope)) > self::MAX_BYTES) {
            throw $fail('too large');
        }
    }

    /**
     * JSON for the SSE `data:` field: one line, so no field of the SSE frame can be injected (`\n` is escaped).
     *
     * @param array<string, mixed> $envelope
     */
    public static function encode(array $envelope): string
    {
        return json_encode($envelope, JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES | JSON_HEX_TAG | JSON_HEX_AMP);
    }
}
