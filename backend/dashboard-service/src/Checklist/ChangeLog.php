<?php

declare(strict_types=1);

namespace App\Checklist;

use Doctrine\DBAL\ArrayParameterType;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\ParameterType;
use MyDashboard\Shared\Live\LiveChangeDispatcher;
use MyDashboard\Shared\Live\LiveChangeFactory;
use MyDashboard\Shared\Live\LiveEnvelope;
use MyDashboard\Shared\Live\LiveEvent;
use Psr\Log\LoggerInterface;

/**
 * Append side of the change log (C0 4.2 point 6, SR-C11/SR-C13). Rows are references only (no titles or texts);
 * the feed reads the current content with the reader's current access.
 *
 * Sequence numbers: the per-instance counter row is incremented with `INSERT … ON DUPLICATE KEY UPDATE`, which
 * holds the row's exclusive lock until the surrounding transaction commits. Writers of one instance therefore
 * commit in sequence order and a reader never sees seq N+1 before seq N (no gaps, SR-C13). Must be called inside
 * a transaction, once per operation, after the entity rows were locked (lock order: entities, then counter).
 */
final class ChangeLog
{
    public const KIND_UPSERT = 'upsert';
    public const KIND_DELETE = 'delete';
    /** Subtree as it is at read time: `template` (content), `template_full` (content + runs), `run` (run + items). */
    public const KIND_EXPAND = 'expand';
    /** Tombstones of a subtree at read time (template moved to the trash: content; run in the trash: run + items). */
    public const KIND_COLLAPSE = 'collapse';
    /** Addressed to `recipient_user_id` only, no content. */
    public const KIND_ACCESS_REVOKED = 'access_revoked';
    /** Template purged after 30 days in the trash: addressed to each former participant. */
    public const KIND_PURGED = 'purged';

    public function __construct(
        private readonly Connection $db,
        private readonly ?LiveChangeFactory $liveFactory = null,
        private readonly ?LiveChangeDispatcher $liveDispatcher = null,
        private readonly ?LoggerInterface $logger = null,
    ) {
    }

    /**
     * @param list<array{kind: string, entityType: string, entityId: string, templateId?: ?string, runId?: ?string, recipient?: ?string}> $rows
     */
    public function append(string $instanceId, array $rows, ?string $actorUserId, \DateTimeImmutable $now): void
    {
        $count = count($rows);
        if ($count === 0) {
            return;
        }

        $this->db->executeStatement(
            'INSERT INTO checklist_change_counter (instance_id, last_seq, purged_through_seq) VALUES (?, ?, 0) ON DUPLICATE KEY UPDATE last_seq = last_seq + ?',
            [$instanceId, $count, $count],
        );
        $last = (int) $this->db->fetchOne('SELECT last_seq FROM checklist_change_counter WHERE instance_id = ?', [$instanceId]);
        $seq = $last - $count;
        $createdAt = ChecklistStore::format($now);

        foreach (array_chunk($rows, 200) as $chunk) {
            $values = [];
            $params = [];
            foreach ($chunk as $row) {
                $values[] = '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)';
                array_push(
                    $params,
                    $instanceId,
                    ++$seq,
                    $row['kind'],
                    $row['entityType'],
                    $row['entityId'],
                    $row['templateId'] ?? null,
                    $row['runId'] ?? null,
                    $row['recipient'] ?? null,
                    $actorUserId,
                    $createdAt,
                );
            }
            $this->db->executeStatement(
                'INSERT INTO checklist_change (instance_id, change_seq, kind, entity_type, entity_id, template_id, run_id, recipient_user_id, actor_user_id, created_at) VALUES ' . implode(', ', $values),
                $params,
            );
        }

        $this->notifyLive($instanceId, $rows);
    }

    /**
     * L2 (E7, SR-L40): "the feed moved" for the participants of the touched templates (owner + active shares) and the
     * explicit recipients (access revoked, purged). No ids, no version: the client only calls engine.sync(). Staged
     * inside the surrounding transaction and sent after its commit (LiveChangeDispatcher); never breaks the write.
     *
     * @param list<array{kind: string, entityType: string, entityId: string, templateId?: ?string, runId?: ?string, recipient?: ?string}> $rows
     */
    private function notifyLive(string $instanceId, array $rows): void
    {
        if ($this->liveFactory === null || $this->liveDispatcher === null) {
            return;
        }
        try {
            $recipients = [];
            $templateIds = [];
            foreach ($rows as $row) {
                if (($row['recipient'] ?? null) !== null) {
                    $recipients[] = (string) $row['recipient'];
                }
                if (($row['templateId'] ?? null) !== null) {
                    $templateIds[(string) $row['templateId']] = true;
                }
            }
            if ($templateIds !== []) {
                $ids = array_keys($templateIds);
                $owners = $this->db->fetchFirstColumn(
                    'SELECT owner_user_id FROM checklist_template WHERE instance_id = ? AND id IN (?)',
                    [$instanceId, $ids],
                    [ParameterType::STRING, ArrayParameterType::STRING],
                );
                $shares = $this->db->fetchFirstColumn(
                    'SELECT user_id FROM checklist_template_share WHERE instance_id = ? AND template_id IN (?) AND revoked_at IS NULL',
                    [$instanceId, $ids],
                    [ParameterType::STRING, ArrayParameterType::STRING],
                );
                $recipients = array_merge($recipients, array_map('strval', $owners), array_map('strval', $shares));
            }
            $this->liveDispatcher->queue(
                $this->liveFactory->forInstanceUsers(LiveEvent::ChecklistFeedAdvanced, LiveEnvelope::TYPE_CHECKLIST, $instanceId, array_values(array_unique($recipients))),
            );
        } catch (\Throwable $e) {
            $this->logger?->warning('live_change_build_failed', ['event' => 'live_change_build_failed', 'error' => $e::class]);
        }
    }

    public function lastSeq(string $instanceId): int
    {
        return (int) $this->db->fetchOne('SELECT last_seq FROM checklist_change_counter WHERE instance_id = ?', [$instanceId]);
    }

    public function purgedThroughSeq(string $instanceId): int
    {
        return (int) $this->db->fetchOne('SELECT purged_through_seq FROM checklist_change_counter WHERE instance_id = ?', [$instanceId]);
    }
}
