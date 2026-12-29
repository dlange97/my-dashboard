<?php

declare(strict_types=1);

namespace App\Checklist;

use Doctrine\DBAL\Connection;

/**
 * DBAL access to the checklist tables. Every statement names `instance_id = ?` explicitly (SR-C4: the Doctrine
 * instance filter does not cover DBAL); ChecklistInstanceScopeTest greps this module for it. Access is always
 * derived from the parent chain stored in the database, never from the payload (SR-C2).
 */
final class ChecklistStore
{
    public const DATE_FORMAT = 'Y-m-d H:i:s';

    private const TABLES = [
        'template' => 'checklist_template',
        'section'  => 'checklist_section',
        'item'     => 'checklist_item',
        'run'      => 'checklist_run',
        'run_item' => 'checklist_run_item',
    ];

    public function __construct(private readonly Connection $db)
    {
    }

    public function connection(): Connection
    {
        return $this->db;
    }

    public static function now(): \DateTimeImmutable
    {
        return (new \DateTimeImmutable('@' . time()))->setTimezone(new \DateTimeZone('UTC'));
    }

    public static function format(\DateTimeImmutable $at): string
    {
        return $at->setTimezone(new \DateTimeZone('UTC'))->format(self::DATE_FORMAT);
    }

    /** Stored UTC DATETIME → ISO 8601 with Z (API). */
    public static function iso(mixed $value): ?string
    {
        if (!is_string($value) || $value === '') {
            return null;
        }

        return (new \DateTimeImmutable($value, new \DateTimeZone('UTC')))->format('Y-m-d\TH:i:s\Z');
    }

    /** @return array<string, mixed>|null */
    public function find(string $entityType, string $instanceId, string $id, bool $lock = false): ?array
    {
        $table = self::TABLES[$entityType] ?? throw new \InvalidArgumentException('Unknown entity type.');
        $row = $this->db->fetchAssociative(
            'SELECT * FROM ' . $table . ' WHERE instance_id = ? AND id = ?' . ($lock ? ' FOR UPDATE' : ''),
            [$instanceId, $id],
        );

        return $row === false ? null : $row;
    }

    /** @return list<array<string, mixed>> */
    public function sections(string $instanceId, string $templateId): array
    {
        return $this->db->fetchAllAssociative(
            'SELECT * FROM checklist_section WHERE instance_id = ? AND template_id = ? ORDER BY position, id',
            [$instanceId, $templateId],
        );
    }

    /** @return list<array<string, mixed>> */
    public function items(string $instanceId, string $templateId): array
    {
        return $this->db->fetchAllAssociative(
            'SELECT * FROM checklist_item WHERE instance_id = ? AND template_id = ? ORDER BY position, id',
            [$instanceId, $templateId],
        );
    }

    /** @return list<array<string, mixed>> */
    public function runItems(string $instanceId, string $runId): array
    {
        return $this->db->fetchAllAssociative(
            'SELECT * FROM checklist_run_item WHERE instance_id = ? AND run_id = ? ORDER BY position, id',
            [$instanceId, $runId],
        );
    }

    /** @param list<mixed> $params */
    public function count(string $sql, array $params): int
    {
        return (int) $this->db->fetchOne($sql, $params);
    }

    /**
     * Owner or active recipient. `$lock` reads the share row FOR SHARE inside the operation's transaction, so an
     * unshare running at the same time is serialized with the write (SR-C5).
     *
     * @param array<string, mixed> $template
     */
    public function templateAccess(string $instanceId, array $template, string $userId, bool $lock = false): bool
    {
        if ($template['owner_user_id'] === $userId) {
            return true;
        }

        return $this->db->fetchOne(
            'SELECT 1 FROM checklist_template_share WHERE instance_id = ? AND template_id = ? AND user_id = ? AND revoked_at IS NULL' . ($lock ? ' FOR SHARE' : ''),
            [$instanceId, $template['id'], $userId],
        ) !== false;
    }

    /** The user held a share that was revoked: `access_revoked` instead of `not_found` (SR-C23). */
    public function hadShare(string $instanceId, string $templateId, string $userId): bool
    {
        return $this->db->fetchOne(
            'SELECT 1 FROM checklist_template_share WHERE instance_id = ? AND template_id = ? AND user_id = ? AND revoked_at IS NOT NULL',
            [$instanceId, $templateId, $userId],
        ) !== false;
    }

    /** @return list<string> */
    public function activeRecipients(string $instanceId, string $templateId): array
    {
        return array_map('strval', $this->db->fetchFirstColumn(
            'SELECT user_id FROM checklist_template_share WHERE instance_id = ? AND template_id = ? AND revoked_at IS NULL ORDER BY granted_at, user_id',
            [$instanceId, $templateId],
        ));
    }

    /**
     * Access to a run: through its template, or (template purged) as a frozen participant.
     *
     * @param array<string, mixed> $run
     */
    public function runAccess(string $instanceId, array $run, string $userId, bool $lock = false): bool
    {
        if ($run['template_id'] !== null) {
            $template = $this->find('template', $instanceId, (string) $run['template_id']);

            return $template !== null && $this->templateAccess($instanceId, $template, $userId, $lock);
        }

        return in_array($userId, self::frozenParticipants($run), true);
    }

    /** @param array<string, mixed> $run */
    public function hadRunAccess(string $instanceId, array $run, string $userId): bool
    {
        return $run['template_id'] !== null && $this->hadShare($instanceId, (string) $run['template_id'], $userId);
    }

    /**
     * @param array<string, mixed> $run
     * @return list<string>
     */
    public static function frozenParticipants(array $run): array
    {
        $decoded = is_string($run['frozen_participants'] ?? null) ? json_decode($run['frozen_participants'], true) : null;

        return is_array($decoded) ? array_values(array_map('strval', $decoded)) : [];
    }

    /** Template id of a hard-deleted section or item, from its tombstone in the change log (`deleted`, C0 4.3). */
    public function tombstoneTemplate(string $instanceId, string $entityType, string $entityId): ?string
    {
        $templateId = $this->db->fetchOne(
            "SELECT template_id FROM checklist_change WHERE instance_id = ? AND entity_type = ? AND entity_id = ? AND kind = 'delete' ORDER BY change_seq DESC LIMIT 1",
            [$instanceId, $entityType, $entityId],
        );

        return is_string($templateId) ? $templateId : null;
    }

    /** Run id of a hard-deleted run item, from its tombstone. */
    public function tombstoneRun(string $instanceId, string $entityId): ?string
    {
        $runId = $this->db->fetchOne(
            "SELECT run_id FROM checklist_change WHERE instance_id = ? AND entity_type = 'run_item' AND entity_id = ? AND kind = 'delete' ORDER BY change_seq DESC LIMIT 1",
            [$instanceId, $entityId],
        );

        return is_string($runId) ? $runId : null;
    }
}
