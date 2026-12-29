<?php

declare(strict_types=1);

namespace App\Checklist;

use Doctrine\DBAL\Connection;
use MyDashboard\Shared\Security\JwtUser;

/**
 * Display names of checklist participants per instance (UX A1): clients show "Anna · 10:04" offline and without
 * access to the user directory. Names come from the JWT of the acting user and from auth-service when a template is
 * shared. A name is plain text (≤ 200 characters, control and bidi characters dropped); an unknown user has none.
 */
final class ParticipantDirectory
{
    private const MAX_NAME = 200;

    public function __construct(private readonly Connection $db)
    {
    }

    public function rememberActor(JwtUser $user, string $instanceId): void
    {
        $name = trim(trim((string) $user->getFirstName()) . ' ' . trim((string) $user->getLastName()));
        $this->remember($instanceId, $user->getUserId(), $name === '' ? null : $name);
    }

    public function remember(string $instanceId, string $userId, ?string $displayName): void
    {
        $displayName = self::clean($displayName);
        $current = $this->db->fetchAssociative(
            'SELECT display_name FROM checklist_participant WHERE instance_id = ? AND user_id = ?',
            [$instanceId, $userId],
        );
        if ($current !== false && ($displayName === null || $current['display_name'] === $displayName)) {
            return; // keep a known name when this source has none
        }

        $this->db->executeStatement(
            'INSERT INTO checklist_participant (instance_id, user_id, display_name, updated_at) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE display_name = VALUES(display_name), updated_at = VALUES(updated_at)',
            [$instanceId, $userId, $displayName, ChecklistStore::format(ChecklistStore::now())],
        );
    }

    /**
     * @param list<string> $userIds
     * @return list<array{userId: string, displayName: ?string, initials: ?string}>
     */
    public function describe(string $instanceId, array $userIds): array
    {
        return $this->describeEach($instanceId, [$userIds])[0];
    }

    /**
     * The same for many groups (one per template) with one lookup of the names.
     *
     * @template K of array-key
     * @param array<K, list<string>> $groups
     * @return array<K, list<array{userId: string, displayName: ?string, initials: ?string}>>
     */
    public function describeEach(string $instanceId, array $groups): array
    {
        $groups = array_map(
            static fn(array $ids): array => array_values(array_unique(array_filter($ids, static fn(string $id): bool => $id !== ''))),
            $groups,
        );
        $userIds = array_values(array_unique(array_merge(...array_values($groups))));

        $names = [];
        foreach (array_chunk($userIds, 500) as $chunk) {
            $rows = $this->db->fetchAllAssociative(
                'SELECT user_id, display_name FROM checklist_participant WHERE instance_id = ? AND user_id IN (?)',
                [$instanceId, $chunk],
                [\Doctrine\DBAL\ParameterType::STRING, \Doctrine\DBAL\ArrayParameterType::STRING],
            );
            foreach ($rows as $row) {
                $names[(string) $row['user_id']] = $row['display_name'] === null ? null : (string) $row['display_name'];
            }
        }

        return array_map(static fn(array $ids): array => array_map(static fn(string $id): array => [
            'userId'      => $id,
            'displayName' => $names[$id] ?? null,
            'initials'    => self::initials($names[$id] ?? null),
        ], $ids), $groups);
    }

    public static function clean(?string $name): ?string
    {
        if ($name === null || preg_match('//u', $name) !== 1) {
            return null;
        }
        $name = trim((string) preg_replace('/[\x{0000}-\x{001F}\x{007F}-\x{009F}\x{202A}-\x{202E}\x{2066}-\x{2069}\x{FFFD}]/u', '', $name));

        return $name === '' ? null : mb_substr($name, 0, self::MAX_NAME);
    }

    public static function initials(?string $name): ?string
    {
        if ($name === null) {
            return null;
        }
        $parts = preg_split('/\s+/u', $name, -1, PREG_SPLIT_NO_EMPTY) ?: [];
        $initials = '';
        foreach (array_slice($parts, 0, 2) as $part) {
            $initials .= mb_strtoupper(mb_substr($part, 0, 1));
        }

        return $initials === '' ? null : $initials;
    }
}
