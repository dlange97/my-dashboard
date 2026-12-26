<?php

declare(strict_types=1);

namespace App\Checklist;

/**
 * Flat records of the API (REST views, sync results, change feed). Server fields only come from the database;
 * `deviceId` never leaves through records (SR-C19). Summaries answer UX A4 without fetching every run.
 */
final class ChecklistRecords
{
    public function __construct(
        private readonly ChecklistStore $store,
        private readonly ParticipantDirectory $participants,
    ) {
    }

    /**
     * @param array<string, mixed> $row
     * @return array<string, mixed>
     */
    public function record(string $entityType, string $instanceId, array $row, string $viewerId): array
    {
        return match ($entityType) {
            'template' => $this->template($instanceId, $row, $viewerId),
            'section'  => self::section($row),
            'item'     => self::item($row),
            'run'      => $this->run($instanceId, $row),
            'run_item' => self::runItem($row),
            default    => throw new \InvalidArgumentException('Unknown entity type.'),
        };
    }

    /**
     * @param array<string, mixed> $row
     * @return array<string, mixed>
     */
    public function template(string $instanceId, array $row, string $viewerId): array
    {
        $id = (string) $row['id'];
        $recipients = $this->store->activeRecipients($instanceId, $id);
        $lastRun = $this->store->connection()->fetchAssociative(
            'SELECT id, status, started_at, completed_at FROM checklist_run WHERE instance_id = ? AND template_id = ? AND deleted_at IS NULL ORDER BY started_at DESC, id DESC LIMIT 1',
            [$instanceId, $id],
        );
        $actors = $this->store->connection()->fetchFirstColumn(
            'SELECT started_by_user_id FROM checklist_run WHERE instance_id = ? AND template_id = ?
             UNION SELECT completed_by_user_id FROM checklist_run WHERE instance_id = ? AND template_id = ? AND completed_by_user_id IS NOT NULL
             UNION SELECT ri.state_changed_by_user_id FROM checklist_run_item ri JOIN checklist_run r ON r.id = ri.run_id
                   WHERE ri.instance_id = ? AND r.instance_id = ? AND r.template_id = ? AND ri.state_changed_by_user_id IS NOT NULL
             UNION SELECT updated_by_user_id FROM checklist_item WHERE instance_id = ? AND template_id = ?',
            [$instanceId, $id, $instanceId, $id, $instanceId, $instanceId, $id, $instanceId, $id],
        );

        $view = [
            'id'              => $id,
            'title'           => (string) $row['title'],
            'description'     => $row['description'],
            'ownerUserId'     => (string) $row['owner_user_id'],
            'version'         => (int) $row['version'],
            'createdAt'       => ChecklistStore::iso($row['created_at']),
            'updatedAt'       => ChecklistStore::iso($row['updated_at']),
            'updatedByUserId' => (string) $row['updated_by_user_id'],
            'deletedAt'       => ChecklistStore::iso($row['deleted_at']),
            'deletedByUserId' => $row['deleted_by_user_id'],
            'itemCount'       => $this->store->count('SELECT COUNT(*) FROM checklist_item WHERE instance_id = ? AND template_id = ?', [$instanceId, $id]),
            'sectionCount'    => $this->store->count('SELECT COUNT(*) FROM checklist_section WHERE instance_id = ? AND template_id = ?', [$instanceId, $id]),
            'activeRunCount'  => $this->store->count("SELECT COUNT(*) FROM checklist_run WHERE instance_id = ? AND template_id = ? AND status = 'in_progress' AND deleted_at IS NULL", [$instanceId, $id]),
            'lastRun'         => $lastRun === false ? null : [
                'id'          => (string) $lastRun['id'],
                'status'      => (string) $lastRun['status'],
                'startedAt'   => ChecklistStore::iso($lastRun['started_at']),
                'completedAt' => ChecklistStore::iso($lastRun['completed_at']),
            ],
            'shareCount'      => count($recipients),
            // Only the owner manages shares; recipients see the participants, not the share list.
            'sharedWithUserIds' => $row['owner_user_id'] === $viewerId ? $recipients : null,
            'participants'    => $this->participants->describe(
                $instanceId,
                array_merge([(string) $row['owner_user_id']], $recipients, array_map('strval', $actors)),
            ),
        ];

        return $view;
    }

    /**
     * @param array<string, mixed> $row
     * @return array<string, mixed>
     */
    public static function section(array $row): array
    {
        return [
            'id'              => (string) $row['id'],
            'templateId'      => (string) $row['template_id'],
            'title'           => (string) $row['title'],
            'position'        => (string) $row['position'],
            'version'         => (int) $row['version'],
            'updatedAt'       => ChecklistStore::iso($row['updated_at']),
            'updatedByUserId' => (string) $row['updated_by_user_id'],
        ];
    }

    /**
     * @param array<string, mixed> $row
     * @return array<string, mixed>
     */
    public static function item(array $row): array
    {
        return [
            'id'              => (string) $row['id'],
            'templateId'      => (string) $row['template_id'],
            'sectionId'       => $row['section_id'],
            'text'            => (string) $row['text'],
            'note'            => $row['note'],
            'required'        => (bool) $row['required'],
            'position'        => (string) $row['position'],
            'version'         => (int) $row['version'],
            'updatedAt'       => ChecklistStore::iso($row['updated_at']),
            'updatedByUserId' => (string) $row['updated_by_user_id'],
        ];
    }

    /**
     * @param array<string, mixed> $row
     * @return array<string, mixed>
     */
    public function run(string $instanceId, array $row): array
    {
        $frozen = ChecklistStore::frozenParticipants($row);
        $counts = $this->store->connection()->fetchAssociative(
            "SELECT COUNT(*) AS total, COALESCE(SUM(state = 'checked'), 0) AS checked, COALESCE(SUM(state = 'skipped'), 0) AS skipped,
                    COALESCE(SUM(required = 1 AND state = 'unchecked'), 0) AS missing FROM checklist_run_item WHERE instance_id = ? AND run_id = ?",
            [$instanceId, $row['id']],
        ) ?: [];

        return [
            'id'                     => (string) $row['id'],
            'templateId'             => $row['template_id'],
            'templateTitle'          => (string) $row['template_title'],
            'templateOwnerUserId'    => (string) $row['template_owner_user_id'],
            'templateVersionAtStart' => (int) $row['template_version_at_start'],
            'title'                  => (string) $row['title'],
            'status'                 => (string) $row['status'],
            'startedByUserId'        => (string) $row['started_by_user_id'],
            'startedAt'              => ChecklistStore::iso($row['started_at']),
            'clientStartedAt'        => ChecklistStore::iso($row['client_started_at']),
            'completedByUserId'      => $row['completed_by_user_id'],
            'completedAt'            => ChecklistStore::iso($row['completed_at']),
            'missingRequiredCount'   => $row['missing_required_count'] === null ? null : (int) $row['missing_required_count'],
            'snapshotSource'         => (string) $row['snapshot_source'],
            'itemCount'              => (int) ($counts['total'] ?? 0),
            'checkedCount'           => (int) ($counts['checked'] ?? 0),
            'skippedCount'           => (int) ($counts['skipped'] ?? 0),
            'missingRequiredNow'     => (int) ($counts['missing'] ?? 0),
            'version'                => (int) $row['version'],
            'updatedAt'              => ChecklistStore::iso($row['updated_at']),
            'updatedByUserId'        => (string) $row['updated_by_user_id'],
            'deletedAt'              => ChecklistStore::iso($row['deleted_at']),
            'deletedByUserId'        => $row['deleted_by_user_id'],
            // After the template purge the run keeps its own participants (C0 2.5).
            'participants'           => $row['template_id'] === null ? $this->participants->describe($instanceId, $frozen) : null,
        ];
    }

    /**
     * @param array<string, mixed> $row
     * @return array<string, mixed>
     */
    public static function runItem(array $row): array
    {
        return [
            'id'                   => (string) $row['id'],
            'runId'                => (string) $row['run_id'],
            'sourceItemId'         => $row['source_item_id'],
            'sectionId'            => $row['section_id'],
            'sectionTitle'         => $row['section_title'],
            'text'                 => (string) $row['text'],
            'note'                 => $row['note'],
            'required'             => (bool) $row['required'],
            'position'             => (string) $row['position'],
            'adHoc'                => (bool) $row['ad_hoc'],
            'state'                => (string) $row['state'],
            'stateChangedByUserId' => $row['state_changed_by_user_id'],
            'stateChangedAt'       => ChecklistStore::iso($row['state_changed_at']),
            'clientStateChangedAt' => ChecklistStore::iso($row['client_state_changed_at']),
            'version'              => (int) $row['version'],
            'updatedAt'            => ChecklistStore::iso($row['updated_at']),
            'updatedByUserId'      => (string) $row['updated_by_user_id'],
        ];
    }

    /**
     * Template id for template content, the template (or, after a purge, the run itself) for run records.
     *
     * @param array<string, mixed>      $row
     * @param array<string, mixed>|null $run parent run of a run item
     */
    public static function rootId(string $entityType, array $row, ?array $run = null): string
    {
        return match ($entityType) {
            'template'           => (string) $row['id'],
            'section', 'item'    => (string) $row['template_id'],
            'run'                => (string) ($row['template_id'] ?? $row['id']),
            'run_item'           => (string) ($run['template_id'] ?? $run['id'] ?? $row['run_id']),
            default              => throw new \InvalidArgumentException('Unknown entity type.'),
        };
    }
}
