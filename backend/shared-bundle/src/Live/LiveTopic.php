<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Live;

/**
 * The only hub topics that exist (L2, SR-L01, SR-L05, SR-L09). All of them are exact topics, built on the server:
 *
 *   /u/{userId}                         account-wide events of one user (E9-E12)
 *   /i/{instanceId}/u/{userId}          resource events of one user in one instance (E1-E8)
 *   /i/{instanceId}/perm/{permission}   the two live admin views of K34 (E13): users.view, access-requests
 *
 * No instance-wide topic, no public topic, no wildcard, no template. A new permission topic needs a security review.
 */
final class LiveTopic
{
    /** SR-L01: ids are UUIDs today; the allowlist is wider on purpose but never contains `/`, `*`, `{` or `%`. */
    public const ID_PATTERN = '[A-Za-z0-9_-]{1,64}';

    public const PERM_USERS_VIEW = 'users.view';
    public const PERM_ACCESS_REQUESTS = 'access-requests';

    /** K34 / SR-L05: the complete list. */
    public const PERMISSIONS = [self::PERM_USERS_VIEW, self::PERM_ACCESS_REQUESTS];

    /** SR-L01: at most 16 topics in one subscriber token (and 16 `match` parameters in nginx). */
    public const MAX_TOPICS_PER_TOKEN = 16;

    private const PATTERN = '~\A(?:/u/' . self::ID_PATTERN
        . '|/i/' . self::ID_PATTERN . '/u/' . self::ID_PATTERN
        . '|/i/' . self::ID_PATTERN . '/perm/(?:users\.view|access-requests))\z~';

    public static function user(string $userId): string
    {
        return self::checked('/u/' . $userId);
    }

    public static function instanceUser(string $instanceId, string $userId): string
    {
        return self::checked('/i/' . $instanceId . '/u/' . $userId);
    }

    public static function permission(string $instanceId, string $permission): string
    {
        if (!in_array($permission, self::PERMISSIONS, true)) {
            throw new \InvalidArgumentException('Unknown live permission topic.');
        }

        return self::checked('/i/' . $instanceId . '/perm/' . $permission);
    }

    public static function isValid(string $topic): bool
    {
        return preg_match(self::PATTERN, $topic) === 1;
    }

    public static function isValidId(string $id): bool
    {
        return preg_match('~\A' . self::ID_PATTERN . '\z~', $id) === 1;
    }

    private static function checked(string $topic): string
    {
        if (!self::isValid($topic)) {
            throw new \InvalidArgumentException('Invalid live topic id.');
        }

        return $topic;
    }
}
