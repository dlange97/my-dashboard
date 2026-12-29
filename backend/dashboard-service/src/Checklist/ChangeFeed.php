<?php

declare(strict_types=1);

namespace App\Checklist;

use Doctrine\DBAL\ArrayParameterType;
use Doctrine\DBAL\ParameterType;

/**
 * Read side of the change feed (C0 4.2 point 6, SR-C11/C12/C15). The log holds references; content is read now,
 * with the reader's CURRENT access, so a revoked recipient gets `access_revoked {templateId}` and nothing else, and
 * a user who never had access gets no entry at all (not even a tombstone).
 *
 * Cursor null = snapshot: every template the user can access (ordered by id) and every detached run they take part
 * in, then the log from the head seen at the start. Expansions are ordered by (rank, id) and resume after
 * (rank, lastId), so one root never has to fit in a page. A page holds at most `limit` (≤ 500) records and 1 MiB,
 * and reads at most SCAN_BUDGET log rows (C-SEC-02: rows the reader cannot see cost the same as delivered ones).
 */
final class ChangeFeed
{
    public const MAX_LIMIT = 500;
    public const MAX_PAGE_BYTES = 1048576;
    public const HORIZON_DAYS = 90;
    /** Finished runs per template delivered by the snapshot (C0 4.1: the last 20; older ones are online only). */
    public const SNAPSHOT_FINISHED_RUNS = 20;
    /** C-SEC-02: log rows read per page at most (delivered or skipped); the cursor moves past them either way. */
    public const SCAN_BUDGET = 5000;
    /** C-SEC-02: a log cursor further behind the head than this gets `resetRequired` (a snapshot is cheaper). */
    public const MAX_REPLAY_LAG = 100000;

    private const BATCH = 100;
    private const LOG_BATCH = 500;
    private const RANK_TEMPLATE = 0;
    private const RANK_SECTIONS = 1;
    private const RANK_ITEMS = 2;
    private const RANK_RUNS = 3;
    private const RANK_RUN_ITEMS = 4;

    /** @var list<array<string, mixed>> */
    private array $buffer = [];
    private int $bytes = 0;
    private int $limit = self::MAX_LIMIT;
    /** @var array<string, bool> */
    private array $accessMemo = [];
    private int $scanned = 0;

    public function __construct(
        private readonly ChecklistStore $store,
        private readonly ChecklistRecords $records,
        private readonly ChangeLog $log,
        private readonly CursorCodec $codec,
    ) {
    }

    /**
     * Validates a cursor before anything is applied (400 invalid_cursor).
     *
     * @return array<string, mixed>|null null = snapshot from the start
     */
    public function decode(?string $cursor, string $userId, string $instanceId): ?array
    {
        return $cursor === null || $cursor === '' ? null : $this->codec->decode($cursor, $userId, $instanceId);
    }

    /**
     * @param array<string, mixed>|null $state decoded cursor
     * @return array{changes: list<array<string, mixed>>, cursor: ?string, hasMore: bool, resetRequired?: bool, estimatedTotal?: int}
     */
    public function page(string $userId, string $instanceId, ?array $state, int $limit = self::MAX_LIMIT): array
    {
        $this->buffer = [];
        $this->bytes = 0;
        $this->accessMemo = [];
        $this->scanned = 0;
        $this->limit = max(1, min(self::MAX_LIMIT, $limit));

        $estimated = null;
        if ($state === null) {
            $state = ['m' => 's', 'h' => $this->log->lastSeq($instanceId), 'rk' => 't', 'r' => '', 'a' => 0, 'k' => 0, 'l' => ''];
            $estimated = $this->estimate($userId, $instanceId);
        } elseif ($this->tooOld($state, $instanceId)) {
            return ['changes' => [], 'cursor' => null, 'hasMore' => true, 'resetRequired' => true];
        }

        $full = false;
        if ($state['m'] === 's') {
            [$state, $full] = $this->snapshot($userId, $instanceId, $state);
        }
        if (!$full && $state['m'] === 'l') {
            [$state, $full] = $this->fromLog($userId, $instanceId, $state);
        }

        $page = [
            'changes' => $this->buffer,
            'cursor'  => $this->codec->encode($userId, $instanceId, self::cursorState($state)),
            'hasMore' => $full,
        ];
        if ($estimated !== null) {
            $page['estimatedTotal'] = $estimated;
        }

        return $page;
    }

    /**
     * Current record for a sync result, only with current access (SR-C6/SR-C11).
     *
     * @return array{entityType: string, entityId: string, version: int, data: array<string, mixed>, rootId: string}|null
     */
    public function current(string $entityType, string $instanceId, string $entityId, string $viewerId): ?array
    {
        $row = $this->store->find($entityType, $instanceId, $entityId);
        if ($row === null) {
            return null;
        }
        $run = null;
        if ($entityType === 'run_item') {
            $run = $this->store->find('run', $instanceId, (string) $row['run_id']);
            if ($run === null || !$this->store->runAccess($instanceId, $run, $viewerId)) {
                return null;
            }
        } elseif ($entityType === 'run') {
            if (!$this->store->runAccess($instanceId, $row, $viewerId)) {
                return null;
            }
        } else {
            $template = $entityType === 'template' ? $row : $this->store->find('template', $instanceId, (string) $row['template_id']);
            if ($template === null || !$this->store->templateAccess($instanceId, $template, $viewerId)) {
                return null;
            }
            // C-SEC-L1 (C0 2.5): recipients lose the view of a trashed template, also in sync results.
            if ($template['deleted_at'] !== null && $template['owner_user_id'] !== $viewerId) {
                return null;
            }
        }

        return [
            'entityType' => $entityType,
            'entityId'   => $entityId,
            'version'    => (int) $row['version'],
            'data'       => $this->records->record($entityType, $instanceId, $row, $viewerId),
            'rootId'     => ChecklistRecords::rootId($entityType, $row, $run),
        ];
    }

    /** @param array<string, mixed> $state */
    private function tooOld(array $state, string $instanceId): bool
    {
        if ((int) $state['t'] < time() - self::HORIZON_DAYS * 86400) {
            return true;
        }
        $seq = $state['m'] === 'l' ? (int) ($state['s'] ?? 0) : (int) ($state['h'] ?? 0);
        if ($seq < $this->log->purgedThroughSeq($instanceId)) {
            return true;
        }

        return $this->lag($state, $instanceId) > self::MAX_REPLAY_LAG;
    }

    /**
     * C-SEC-02: does reading from this cursor mean a catch-up (more log rows than one page scans)? The caller rate
     * limits such reads, so replaying an old cursor cannot make every request scan a long log.
     *
     * @param array<string, mixed>|null $state decoded cursor (null = snapshot, never a catch-up)
     */
    public function isCatchUp(?array $state, string $instanceId): bool
    {
        return $state !== null && $this->lag($state, $instanceId) > self::SCAN_BUDGET;
    }

    /**
     * Log rows between the cursor and the head (the sequence has no gaps, SR-C13).
     *
     * @param array<string, mixed> $state
     */
    private function lag(array $state, string $instanceId): int
    {
        $seq = $state['m'] === 'l' ? (int) ($state['s'] ?? 0) : (int) ($state['h'] ?? 0);

        return max(0, $this->log->lastSeq($instanceId) - $seq);
    }

    /**
     * @param array<string, mixed> $state
     * @return array<string, int|string|null>
     */
    private static function cursorState(array $state): array
    {
        return $state['m'] === 's'
            ? ['m' => 's', 'h' => (int) $state['h'], 'rk' => (string) $state['rk'], 'r' => (string) $state['r'], 'a' => (int) $state['a'], 'k' => (int) $state['k'], 'l' => (string) $state['l']]
            : ['m' => 'l', 's' => (int) $state['s'], 'k' => (int) $state['k'], 'l' => (string) $state['l']];
    }

    // ── Snapshot ─────────────────────────────────────────────────────

    /**
     * State: rk = root kind (t: templates, d: detached runs), r = current root id, a = 1 while inside root r.
     *
     * @param array<string, mixed> $state
     * @return array{0: array<string, mixed>, 1: bool}
     */
    private function snapshot(string $userId, string $instanceId, array $state): array
    {
        while (true) {
            if ((int) $state['a'] === 1) {
                $root = (string) $state['r'];
                $resume = $state['rk'] === 't'
                    ? $this->expand($userId, $instanceId, 'upsert', $root, null, self::RANK_TEMPLATE, self::RANK_RUN_ITEMS, (int) $state['k'], (string) $state['l'], true)
                    : $this->expand($userId, $instanceId, 'upsert', null, $root, self::RANK_RUNS, self::RANK_RUN_ITEMS, (int) $state['k'], (string) $state['l'], true);
                if ($resume !== null) {
                    return [['k' => $resume[0], 'l' => $resume[1]] + $state, true];
                }
                $state = ['a' => 0, 'k' => 0, 'l' => ''] + $state;
            }
            if ($this->isFull()) {
                return [$state, true];
            }
            $next = $state['rk'] === 't' ? $this->nextTemplateRoot($userId, $instanceId, (string) $state['r']) : $this->nextDetachedRun($userId, $instanceId, (string) $state['r']);
            if ($next !== null) {
                $state = ['r' => $next, 'a' => 1, 'k' => $state['rk'] === 't' ? self::RANK_TEMPLATE : self::RANK_RUNS, 'l' => ''] + $state;
                continue;
            }
            if ($state['rk'] === 't') {
                $state = ['rk' => 'd', 'r' => '', 'a' => 0] + $state;
                continue;
            }

            return [['m' => 'l', 's' => (int) $state['h'], 'k' => 0, 'l' => ''], false];
        }
    }

    private function nextTemplateRoot(string $userId, string $instanceId, string $after): ?string
    {
        $id = $this->store->connection()->fetchOne(
            'SELECT t.id FROM checklist_template t WHERE t.instance_id = ? AND t.id > ? AND (t.owner_user_id = ? OR EXISTS (
                SELECT 1 FROM checklist_template_share s WHERE s.instance_id = ? AND s.template_id = t.id AND s.user_id = ? AND s.revoked_at IS NULL))
             ORDER BY t.id LIMIT 1',
            [$instanceId, $after, $userId, $instanceId, $userId],
        );

        return is_string($id) ? $id : null;
    }

    private function nextDetachedRun(string $userId, string $instanceId, string $after): ?string
    {
        $id = $this->store->connection()->fetchOne(
            'SELECT id FROM checklist_run WHERE instance_id = ? AND template_id IS NULL AND deleted_at IS NULL AND id > ? AND JSON_CONTAINS(frozen_participants, JSON_QUOTE(?)) ORDER BY id LIMIT 1',
            [$instanceId, $after, $userId],
        );

        return is_string($id) ? $id : null;
    }

    /** UX A7: upper estimate of the records of a full download (history counted in full). */
    private function estimate(string $userId, string $instanceId): int
    {
        $access = '(t.owner_user_id = ? OR EXISTS (SELECT 1 FROM checklist_template_share s WHERE s.instance_id = ? AND s.template_id = t.id AND s.user_id = ? AND s.revoked_at IS NULL))';
        $p = [$instanceId, $userId, $instanceId, $userId];
        $count = static fn(array $row): int => (int) array_sum(array_map('intval', $row));
        $db = $this->store->connection();

        $templates = $count($db->fetchAssociative(
            "SELECT COUNT(*) AS t,
                    COALESCE(SUM((SELECT COUNT(*) FROM checklist_section x WHERE x.instance_id = t.instance_id AND x.template_id = t.id)), 0) AS s,
                    COALESCE(SUM((SELECT COUNT(*) FROM checklist_item x WHERE x.instance_id = t.instance_id AND x.template_id = t.id)), 0) AS i
             FROM checklist_template t WHERE t.instance_id = ? AND t.deleted_at IS NULL AND $access",
            [$instanceId, ...array_slice($p, 1)],
        ) ?: []);
        $runs = $count($db->fetchAssociative(
            "SELECT COUNT(*) AS r, COALESCE(SUM((SELECT COUNT(*) FROM checklist_run_item x WHERE x.instance_id = r.instance_id AND x.run_id = r.id)), 0) AS ri
             FROM checklist_run r JOIN checklist_template t ON t.id = r.template_id AND t.instance_id = r.instance_id
             WHERE r.instance_id = ? AND r.deleted_at IS NULL AND $access",
            [$instanceId, ...array_slice($p, 1)],
        ) ?: []);

        return $templates + $runs;
    }

    // ── Log ──────────────────────────────────────────────────────────

    /**
     * State: s = last fully delivered seq; (k, l) = progress inside row s + 1.
     *
     * @param array<string, mixed> $state
     * @return array{0: array<string, mixed>, 1: bool}
     */
    private function fromLog(string $userId, string $instanceId, array $state): array
    {
        while (true) {
            $rows = $this->store->connection()->fetchAllAssociative(
                'SELECT * FROM checklist_change WHERE instance_id = ? AND change_seq > ? ORDER BY change_seq LIMIT ?',
                [$instanceId, (int) $state['s'], min(self::LOG_BATCH, self::SCAN_BUDGET - $this->scanned)],
                [ParameterType::STRING, ParameterType::INTEGER, ParameterType::INTEGER],
            );
            if ($rows === []) {
                return [$state, false];
            }
            foreach ($rows as $row) {
                if ($this->isFull()) {
                    return [$state, true];
                }
                $resume = $this->logRow($userId, $instanceId, $row, (int) $state['k'], (string) $state['l']);
                if ($resume !== null) {
                    return [['k' => $resume[0], 'l' => $resume[1]] + $state, true];
                }
                $state = ['s' => (int) $row['change_seq'], 'k' => 0, 'l' => ''] + $state;
                if (++$this->scanned >= self::SCAN_BUDGET) {
                    // C-SEC-02: the page ends here, also when it is empty; the cursor is past every scanned row.
                    return [$state, true];
                }
            }
        }
    }

    /**
     * @param array<string, mixed> $row
     * @return array{0: int, 1: string}|null resume position when the page filled up inside this row
     */
    private function logRow(string $userId, string $instanceId, array $row, int $rank, string $lastId): ?array
    {
        $kind = (string) $row['kind'];
        $templateId = $row['template_id'] === null ? null : (string) $row['template_id'];
        $runId = $row['run_id'] === null ? null : (string) $row['run_id'];
        $recipient = $row['recipient_user_id'];

        if ($kind === ChangeLog::KIND_ACCESS_REVOKED || $kind === ChangeLog::KIND_PURGED) {
            if ($recipient !== $userId || $templateId === null) {
                return null;
            }
            if ($kind === ChangeLog::KIND_ACCESS_REVOKED && $this->rowAccess($userId, $instanceId, $templateId, null)) {
                return null; // shared again since: an expansion follows
            }
            $change = ['kind' => 'access_revoked', 'entityType' => 'template', 'entityId' => $templateId, 'rootId' => $templateId];
            if ($kind === ChangeLog::KIND_PURGED) {
                $change['data'] = ['reason' => 'purged'];
            }

            return $this->push($change) ? null : [0, ''];
        }
        if (($recipient !== null && $recipient !== $userId) || !$this->rowAccess($userId, $instanceId, $templateId, $runId)) {
            return null;
        }

        $entityType = (string) $row['entity_type'];
        $entityId = (string) $row['entity_id'];

        return match ($kind) {
            ChangeLog::KIND_UPSERT => $this->upsertOne($userId, $instanceId, $entityType, $entityId) ? null : [0, ''],
            ChangeLog::KIND_DELETE => $this->push(['kind' => 'delete', 'entityType' => $entityType, 'entityId' => $entityId, 'rootId' => $templateId ?? $runId ?? $entityId]) ? null : [0, ''],
            ChangeLog::KIND_EXPAND => match ($entityType) {
                'template'      => $this->expand($userId, $instanceId, 'upsert', $entityId, null, self::RANK_TEMPLATE, self::RANK_ITEMS, $rank, $lastId, false),
                'template_full' => $this->expand($userId, $instanceId, 'upsert', $entityId, null, self::RANK_TEMPLATE, self::RANK_RUN_ITEMS, $rank, $lastId, true),
                default         => $this->expand($userId, $instanceId, 'upsert', null, $entityId, self::RANK_RUNS, self::RANK_RUN_ITEMS, $rank, $lastId, false),
            },
            ChangeLog::KIND_COLLAPSE => $entityType === 'template'
                ? $this->expand($userId, $instanceId, 'delete', $entityId, null, self::RANK_TEMPLATE, self::RANK_ITEMS, $rank, $lastId, false)
                : $this->expand($userId, $instanceId, 'delete', null, $entityId, self::RANK_RUNS, self::RANK_RUN_ITEMS, $rank, $lastId, false),
            default => null,
        };
    }

    /** Access of the reader NOW: through the template, or as a frozen participant of a detached run. */
    private function rowAccess(string $userId, string $instanceId, ?string $templateId, ?string $runId): bool
    {
        $key = ($templateId ?? '-') . '|' . ($runId ?? '-');
        if (isset($this->accessMemo[$key])) {
            return $this->accessMemo[$key];
        }
        $access = false;
        $template = $templateId === null ? null : $this->store->find('template', $instanceId, $templateId);
        if ($template !== null) {
            $access = $this->store->templateAccess($instanceId, $template, $userId);
        } elseif ($runId !== null) {
            $run = $this->store->find('run', $instanceId, $runId);
            $access = $run !== null && $run['template_id'] === null && in_array($userId, ChecklistStore::frozenParticipants($run), true);
        }

        return $this->accessMemo[$key] = $access;
    }

    /** One upsert; hidden (trash) or gone records are skipped. Returns false only when the page is full. */
    private function upsertOne(string $userId, string $instanceId, string $entityType, string $entityId): bool
    {
        $row = $this->store->find($entityType, $instanceId, $entityId);
        if ($row === null) {
            return true;
        }
        $run = null;
        switch ($entityType) {
            case 'template':
                if ($row['deleted_at'] !== null) {
                    return true;
                }
                break;
            case 'section':
            case 'item':
                $template = $this->store->find('template', $instanceId, (string) $row['template_id']);
                if ($template === null || $template['deleted_at'] !== null) {
                    return true;
                }
                break;
            case 'run':
                if ($row['deleted_at'] !== null) {
                    return true;
                }
                break;
            case 'run_item':
                $run = $this->store->find('run', $instanceId, (string) $row['run_id']);
                if ($run === null || $run['deleted_at'] !== null) {
                    return true;
                }
                break;
        }

        return $this->pushRecord($userId, $instanceId, $entityType, $row, $run);
    }

    /**
     * Enumerates a subtree in (rank, id) order from (rank, after lastId) on. Mode `delete` emits tombstones of the
     * rows as they are now. `$snapshotRuns` limits runs to the in-progress ones plus the last finished ones.
     *
     * @return array{0: int, 1: string}|null
     */
    private function expand(string $userId, string $instanceId, string $mode, ?string $templateId, ?string $runId, int $fromRank, int $toRank, int $rank, string $lastId, bool $snapshotRuns): ?array
    {
        $rank = max($rank, $fromRank);
        $template = $templateId === null ? null : $this->store->find('template', $instanceId, $templateId);
        if ($templateId !== null && $template === null) {
            return null;
        }
        $run = $runId === null ? null : $this->store->find('run', $instanceId, $runId);
        if ($runId !== null && ($run === null || ($mode === 'upsert' && $run['deleted_at'] !== null))) {
            return null;
        }
        $contentVisible = $mode === 'delete' || ($template !== null && $template['deleted_at'] === null);
        $runIds = null;

        for (; $rank <= $toRank; ++$rank, $lastId = '') {
            if ($rank <= self::RANK_ITEMS && ($template === null || !$contentVisible)) {
                continue;
            }
            if ($rank === self::RANK_TEMPLATE) {
                if ($lastId === '' && !$this->emit($userId, $instanceId, $mode, 'template', $template, null)) {
                    return [$rank, ''];
                }
                continue;
            }
            if ($rank >= self::RANK_RUNS) {
                $runIds ??= $run !== null ? [(string) $run['id']] : $this->templateRunIds($instanceId, (string) $templateId, $snapshotRuns);
                if ($runIds === []) {
                    break;
                }
            }
            while (true) {
                $rows = $this->childRows($instanceId, $rank, (string) $templateId, $runIds ?? [], $lastId);
                if ($rows === []) {
                    break;
                }
                foreach ($rows as $row) {
                    $parentRun = $rank === self::RANK_RUN_ITEMS ? ($run ?? $this->store->find('run', $instanceId, (string) $row['run_id'])) : null;
                    $type = [self::RANK_SECTIONS => 'section', self::RANK_ITEMS => 'item', self::RANK_RUNS => 'run', self::RANK_RUN_ITEMS => 'run_item'][$rank];
                    if (!$this->emit($userId, $instanceId, $mode, $type, $row, $parentRun)) {
                        return [$rank, $lastId];
                    }
                    $lastId = (string) $row['id'];
                }
            }
        }

        return null;
    }

    /**
     * @param list<string> $runIds
     * @return list<array<string, mixed>>
     */
    private function childRows(string $instanceId, int $rank, string $templateId, array $runIds, string $lastId): array
    {
        $db = $this->store->connection();

        return match ($rank) {
            self::RANK_SECTIONS => $db->fetchAllAssociative('SELECT * FROM checklist_section WHERE instance_id = ? AND template_id = ? AND id > ? ORDER BY id LIMIT ' . self::BATCH, [$instanceId, $templateId, $lastId]),
            self::RANK_ITEMS    => $db->fetchAllAssociative('SELECT * FROM checklist_item WHERE instance_id = ? AND template_id = ? AND id > ? ORDER BY id LIMIT ' . self::BATCH, [$instanceId, $templateId, $lastId]),
            self::RANK_RUNS     => $db->fetchAllAssociative(
                'SELECT * FROM checklist_run WHERE instance_id = ? AND id IN (?) AND id > ? ORDER BY id LIMIT ' . self::BATCH,
                [$instanceId, $runIds, $lastId],
                [ParameterType::STRING, ArrayParameterType::STRING, ParameterType::STRING],
            ),
            default             => $db->fetchAllAssociative(
                'SELECT * FROM checklist_run_item WHERE instance_id = ? AND run_id IN (?) AND id > ? ORDER BY id LIMIT ' . self::BATCH,
                [$instanceId, $runIds, $lastId],
                [ParameterType::STRING, ArrayParameterType::STRING, ParameterType::STRING],
            ),
        };
    }

    /** @return list<string> */
    private function templateRunIds(string $instanceId, string $templateId, bool $snapshotRuns): array
    {
        $db = $this->store->connection();
        $active = $db->fetchFirstColumn(
            "SELECT id FROM checklist_run WHERE instance_id = ? AND template_id = ? AND deleted_at IS NULL AND status = 'in_progress'",
            [$instanceId, $templateId],
        );
        $finished = $db->fetchFirstColumn(
            "SELECT id FROM checklist_run WHERE instance_id = ? AND template_id = ? AND deleted_at IS NULL AND status <> 'in_progress' ORDER BY started_at DESC, id DESC LIMIT " . self::SNAPSHOT_FINISHED_RUNS,
            [$instanceId, $templateId],
        );

        return array_values(array_unique(array_map('strval', array_merge($active, $finished))));
    }

    /**
     * @param array<string, mixed>      $row
     * @param array<string, mixed>|null $run parent run of a run item
     */
    private function emit(string $userId, string $instanceId, string $mode, string $entityType, ?array $row, ?array $run): bool
    {
        if ($row === null) {
            return true;
        }
        if ($mode === 'delete') {
            return $this->push(['kind' => 'delete', 'entityType' => $entityType, 'entityId' => (string) $row['id'], 'rootId' => ChecklistRecords::rootId($entityType, $row, $run)]);
        }

        return $this->pushRecord($userId, $instanceId, $entityType, $row, $run);
    }

    /**
     * @param array<string, mixed>      $row
     * @param array<string, mixed>|null $run
     */
    private function pushRecord(string $userId, string $instanceId, string $entityType, array $row, ?array $run): bool
    {
        return $this->push([
            'kind'       => 'upsert',
            'entityType' => $entityType,
            'entityId'   => (string) $row['id'],
            'version'    => (int) $row['version'],
            'data'       => $this->records->record($entityType, $instanceId, $row, $userId),
            'rootId'     => ChecklistRecords::rootId($entityType, $row, $run),
        ]);
    }

    /** @param array<string, mixed> $change */
    private function push(array $change): bool
    {
        $size = strlen((string) json_encode($change)) + 1;
        if ($this->isFull() || ($this->buffer !== [] && $this->bytes + $size > self::MAX_PAGE_BYTES)) {
            $this->bytes = self::MAX_PAGE_BYTES; // mark the page as full

            return false;
        }
        $this->buffer[] = $change;
        $this->bytes += $size;

        return true;
    }

    private function isFull(): bool
    {
        return count($this->buffer) >= $this->limit || $this->bytes >= self::MAX_PAGE_BYTES;
    }
}
