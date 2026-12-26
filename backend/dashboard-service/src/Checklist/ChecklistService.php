<?php

declare(strict_types=1);

namespace App\Checklist;

use App\Service\NotificationGateway;
use Doctrine\DBAL\ParameterType;
use MyDashboard\Shared\Http\PageRequest;
use MyDashboard\Shared\Http\ProblemHttpException;
use MyDashboard\Shared\Message\ResourceShared;
use MyDashboard\Shared\Sharing\ShareTargetVerifierInterface;
use MyDashboard\Shared\Validation\Violation;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;

/**
 * REST side of the checklists (C0 6.2): reads, and the online-only administration (share, unshare, restore) that is
 * deliberately not a sync operation (SR-C3). An inaccessible resource is 404, exactly like a missing one (SR-C23).
 */
final class ChecklistService
{
    public const MAX_RECIPIENTS = 50;

    private const ACCESSIBLE_TEMPLATE = '(t.owner_user_id = ? OR EXISTS (SELECT 1 FROM checklist_template_share s WHERE s.instance_id = t.instance_id AND s.template_id = t.id AND s.user_id = ? AND s.revoked_at IS NULL))';

    public function __construct(
        private readonly ChecklistStore $store,
        private readonly ChecklistRecords $records,
        private readonly ChangeLog $log,
        private readonly ParticipantDirectory $participants,
        private readonly ShareTargetVerifierInterface $shareTargetVerifier,
        private readonly NotificationGateway $notificationGateway,
    ) {
    }

    /** @return list<array<string, mixed>> templates the user can access, not in the trash, newest change first */
    public function templates(string $userId, string $instanceId): array
    {
        return $this->store->connection()->fetchAllAssociative(
            'SELECT t.* FROM checklist_template t WHERE t.instance_id = ? AND t.deleted_at IS NULL AND ' . self::ACCESSIBLE_TEMPLATE . ' ORDER BY t.updated_at DESC, t.id',
            [$instanceId, $userId, $userId],
        );
    }

    /** @return array{items: list<array<string, mixed>>, pagination: array<string, int>} the owner's trash (K6) */
    public function templateTrash(string $userId, string $instanceId, PageRequest $page): array
    {
        $db = $this->store->connection();
        $total = (int) $db->fetchOne('SELECT COUNT(*) FROM checklist_template WHERE instance_id = ? AND owner_user_id = ? AND deleted_at IS NOT NULL', [$instanceId, $userId]);
        $rows = $db->fetchAllAssociative(
            'SELECT * FROM checklist_template WHERE instance_id = ? AND owner_user_id = ? AND deleted_at IS NOT NULL ORDER BY deleted_at DESC, id LIMIT ? OFFSET ?',
            [$instanceId, $userId, $page->perPage, $page->offset()],
            [ParameterType::STRING, ParameterType::STRING, ParameterType::INTEGER, ParameterType::INTEGER],
        );

        return $page->envelope(array_map(fn(array $row): array => $this->records->template($instanceId, $row, $userId), $rows), $total);
    }

    /**
     * @param array<string, mixed> $row
     * @return array<string, mixed>
     */
    public function templateSummary(string $instanceId, array $row, string $userId): array
    {
        return $this->records->template($instanceId, $row, $userId);
    }

    /** @return array<string, mixed> template with sections and items */
    public function template(string $id, string $userId, string $instanceId): array
    {
        $template = $this->accessibleTemplate($id, $userId, $instanceId);
        if ($template['deleted_at'] !== null && $template['owner_user_id'] !== $userId) {
            throw self::notFound(); // C0 2.5: recipients lose the view of a trashed template
        }

        return $this->records->template($instanceId, $template, $userId) + [
            'sections' => array_map(ChecklistRecords::section(...), $this->store->sections($instanceId, $id)),
            'items'    => array_map(ChecklistRecords::item(...), $this->store->items($instanceId, $id)),
        ];
    }

    /**
     * @return array{items: list<array<string, mixed>>, pagination: array<string, int>}
     */
    public function runs(string $userId, string $instanceId, ?string $templateId, ?string $status, bool $trash, PageRequest $page): array
    {
        $where = ['r.instance_id = ?'];
        $params = [$instanceId];
        if ($trash) {
            // K6: the trash of the runs this user may restore (the starter with access, or the template owner).
            $where[] = 'r.deleted_at IS NOT NULL';
            $where[] = '(r.template_owner_user_id = ? OR (r.started_by_user_id = ? AND ((r.template_id IS NOT NULL AND ' . self::ACCESSIBLE_TEMPLATE . ') OR (r.template_id IS NULL AND JSON_CONTAINS(r.frozen_participants, JSON_QUOTE(?))))))';
            array_push($params, $userId, $userId, $userId, $userId, $userId);
        } else {
            $where[] = 'r.deleted_at IS NULL';
            $where[] = '((r.template_id IS NOT NULL AND ' . self::ACCESSIBLE_TEMPLATE . ') OR (r.template_id IS NULL AND JSON_CONTAINS(r.frozen_participants, JSON_QUOTE(?))))';
            array_push($params, $userId, $userId, $userId);
        }
        if ($templateId !== null) {
            $where[] = 'r.template_id = ?';
            $params[] = $templateId;
        }
        if ($status !== null) {
            $where[] = 'r.status = ?';
            $params[] = $status;
        }
        $from = ' FROM checklist_run r LEFT JOIN checklist_template t ON t.id = r.template_id AND t.instance_id = r.instance_id WHERE ' . implode(' AND ', $where);
        $db = $this->store->connection();
        $total = (int) $db->fetchOne('SELECT COUNT(*)' . $from, $params);
        $types = array_merge(array_fill(0, count($params), ParameterType::STRING), [ParameterType::INTEGER, ParameterType::INTEGER]);
        $rows = $db->fetchAllAssociative(
            'SELECT r.*' . $from . ' ORDER BY ' . ($trash ? 'r.deleted_at DESC' : 'r.started_at DESC') . ', r.id DESC LIMIT ? OFFSET ?',
            [...$params, $page->perPage, $page->offset()],
            $types,
        );

        return $page->envelope(array_map(fn(array $row): array => $this->records->run($instanceId, $row), $rows), $total);
    }

    /** @return array<string, mixed> run with its items */
    public function run(string $id, string $userId, string $instanceId): array
    {
        $run = $this->accessibleRun($id, $userId, $instanceId);
        if ($run['deleted_at'] !== null && !self::mayManageRunTrash($run, $userId)) {
            throw self::notFound();
        }

        return $this->records->run($instanceId, $run) + [
            'items' => array_map(ChecklistRecords::runItem(...), $this->store->runItems($instanceId, $id)),
        ];
    }

    /** @return array{items: list<array<string, mixed>>, pagination: array<string, int>} */
    public function runEvents(string $id, string $userId, string $instanceId, PageRequest $page): array
    {
        $run = $this->accessibleRun($id, $userId, $instanceId);
        if ($run['deleted_at'] !== null && !self::mayManageRunTrash($run, $userId)) {
            throw self::notFound();
        }
        $db = $this->store->connection();
        $total = (int) $db->fetchOne('SELECT COUNT(*) FROM checklist_run_event WHERE instance_id = ? AND run_id = ?', [$instanceId, $id]);
        $rows = $db->fetchAllAssociative(
            'SELECT * FROM checklist_run_event WHERE instance_id = ? AND run_id = ? ORDER BY id LIMIT ? OFFSET ?',
            [$instanceId, $id, $page->perPage, $page->offset()],
            [ParameterType::STRING, ParameterType::STRING, ParameterType::INTEGER, ParameterType::INTEGER],
        );

        return $page->envelope(array_map(static fn(array $row): array => [
            'id'        => (int) $row['id'],
            'type'      => (string) $row['type'],
            'runItemId' => $row['run_item_id'],
            'from'      => $row['from_value'],
            'to'        => $row['to_value'],
            'userId'    => (string) $row['user_id'],
            'serverAt'  => ChecklistStore::iso($row['server_at']),
            'clientAt'  => ChecklistStore::iso($row['client_at']),
            // SR-C19: the device id is shown to its own user only ("another device" for everyone else).
            'deviceId'  => $row['user_id'] === $userId ? $row['device_id'] : null,
        ], $rows), $total);
    }

    /** @return array<string, mixed> */
    public function share(string $id, string $recipient, string $userId, string $instanceId): array
    {
        $template = $this->ownedTemplate($id, $userId, $instanceId);
        $recipient = trim($recipient);
        if ($recipient === '') {
            throw Violation::exception('userId', 'User ID cannot be empty.');
        }
        if ($recipient === $userId) {
            throw Violation::exception('userId', 'The owner already has access to this checklist.');
        }
        $active = $this->store->activeRecipients($instanceId, $id);
        if (in_array($recipient, $active, true)) {
            return $this->template($id, $userId, $instanceId); // idempotent, no second ResourceShared
        }
        if (count($active) >= self::MAX_RECIPIENTS) {
            throw new ProblemHttpException(422, sprintf('A checklist can be shared with at most %d users.', self::MAX_RECIPIENTS), OpRejection::LIMIT_EXCEEDED, [
                ['propertyPath' => 'userId', 'message' => sprintf('At most %d recipients.', self::MAX_RECIPIENTS)],
            ], extra: ['limit' => 'recipients', 'max' => self::MAX_RECIPIENTS]);
        }

        // SR-C21: active member of this instance (auth-service, fail closed: 422 share_target_invalid / 503).
        $displayName = $this->shareTargetVerifier->assertCanReceive($recipient, $instanceId);
        $this->participants->remember($instanceId, $recipient, $displayName);

        $db = $this->store->connection();
        $now = ChecklistStore::now();
        $isNew = $db->transactional(function () use ($db, $id, $recipient, $userId, $instanceId, $now): bool {
            $this->store->find('template', $instanceId, $id, true);
            $row = $db->fetchAssociative(
                'SELECT revoked_at FROM checklist_template_share WHERE instance_id = ? AND template_id = ? AND user_id = ? FOR UPDATE',
                [$instanceId, $id, $recipient],
            );
            $at = ChecklistStore::format($now);
            if ($row === false) {
                $db->insert('checklist_template_share', [
                    'template_id' => $id, 'user_id' => $recipient, 'instance_id' => $instanceId,
                    'granted_at' => $at, 'granted_by_user_id' => $userId,
                ]);
            } elseif ($row['revoked_at'] !== null) {
                $db->executeStatement(
                    'UPDATE checklist_template_share SET revoked_at = NULL, revoked_by_user_id = NULL, granted_at = ?, granted_by_user_id = ? WHERE instance_id = ? AND template_id = ? AND user_id = ?',
                    [$at, $userId, $instanceId, $id, $recipient],
                );
            } else {
                return false;
            }
            // UX A6: the recipient gets the template and its runs without a full reset.
            $this->log->append($instanceId, [
                ['kind' => ChangeLog::KIND_EXPAND, 'entityType' => 'template_full', 'entityId' => $id, 'templateId' => $id, 'recipient' => $recipient],
                ['kind' => ChangeLog::KIND_UPSERT, 'entityType' => 'template', 'entityId' => $id, 'templateId' => $id],
            ], $userId, $now);

            return true;
        });

        if ($isNew) {
            $this->notificationGateway->notifyResourceShared(ResourceShared::TYPE_CHECKLIST, $id, (string) $template['title'], $recipient, $userId, $instanceId);
        }

        return $this->template($id, $userId, $instanceId);
    }

    /** @return array<string, mixed> */
    public function unshare(string $id, string $recipient, string $userId, string $instanceId): array
    {
        // C-SEC-L2: the owner can revoke a share also while the template is in the trash (the runs stay readable
        // through the share until the purge).
        $this->ownedTemplate($id, $userId, $instanceId, allowTrashed: true);
        $db = $this->store->connection();
        $now = ChecklistStore::now();
        $db->transactional(function () use ($db, $id, $recipient, $userId, $instanceId, $now): void {
            $this->store->find('template', $instanceId, $id, true);
            $revoked = $db->executeStatement(
                'UPDATE checklist_template_share SET revoked_at = ?, revoked_by_user_id = ? WHERE instance_id = ? AND template_id = ? AND user_id = ? AND revoked_at IS NULL',
                [ChecklistStore::format($now), $userId, $instanceId, $id, $recipient],
            );
            if ($revoked > 0) {
                // SR-C11: the former recipient gets `access_revoked {templateId}` only.
                $this->log->append($instanceId, [
                    ['kind' => ChangeLog::KIND_ACCESS_REVOKED, 'entityType' => 'template', 'entityId' => $id, 'templateId' => $id, 'recipient' => $recipient],
                    ['kind' => ChangeLog::KIND_UPSERT, 'entityType' => 'template', 'entityId' => $id, 'templateId' => $id],
                ], $userId, $now);
            }
        });

        return $this->template($id, $userId, $instanceId);
    }

    /** @return array<string, mixed> */
    public function restoreTemplate(string $id, string $userId, string $instanceId): array
    {
        $db = $this->store->connection();
        $now = ChecklistStore::now();
        $db->transactional(function () use ($db, $id, $userId, $instanceId, $now): void {
            $template = $this->store->find('template', $instanceId, $id, true);
            if ($template === null || $template['owner_user_id'] !== $userId || $template['deleted_at'] === null) {
                throw new NotFoundHttpException('Checklist not found in the trash.');
            }
            $at = ChecklistStore::format($now);
            $db->executeStatement(
                'UPDATE checklist_template SET deleted_at = NULL, deleted_by_user_id = NULL, version = version + 1, updated_at = ?, updated_by_user_id = ? WHERE instance_id = ? AND id = ?',
                [$at, $userId, $instanceId, $id],
            );
            $this->log->append($instanceId, [['kind' => ChangeLog::KIND_EXPAND, 'entityType' => 'template', 'entityId' => $id, 'templateId' => $id]], $userId, $now);
        });

        return $this->template($id, $userId, $instanceId);
    }

    /** @return array<string, mixed> */
    public function restoreRun(string $id, string $userId, string $instanceId): array
    {
        $db = $this->store->connection();
        $now = ChecklistStore::now();
        $db->transactional(function () use ($db, $id, $userId, $instanceId, $now): void {
            $run = $this->store->find('run', $instanceId, $id, true);
            if ($run === null || $run['deleted_at'] === null || !$this->store->runAccess($instanceId, $run, $userId, true) && $run['template_owner_user_id'] !== $userId || !self::mayManageRunTrash($run, $userId)) {
                throw new NotFoundHttpException('Run not found in the trash.');
            }
            $at = ChecklistStore::format($now);
            $db->executeStatement(
                'UPDATE checklist_run SET deleted_at = NULL, deleted_by_user_id = NULL, version = version + 1, event_count = event_count + 1, updated_at = ?, updated_by_user_id = ? WHERE instance_id = ? AND id = ?',
                [$at, $userId, $instanceId, $id],
            );
            $db->insert('checklist_run_event', [
                'instance_id' => $instanceId, 'run_id' => $id, 'type' => ChecklistRunEventType::RESTORED, 'user_id' => $userId, 'server_at' => $at,
            ]);
            $rows = [['kind' => ChangeLog::KIND_EXPAND, 'entityType' => 'run', 'entityId' => $id, 'templateId' => $run['template_id'], 'runId' => $id]];
            if ($run['template_id'] !== null) {
                $rows[] = ['kind' => ChangeLog::KIND_UPSERT, 'entityType' => 'template', 'entityId' => (string) $run['template_id'], 'templateId' => (string) $run['template_id']];
            }
            $this->log->append($instanceId, $rows, $userId, $now);
        });

        return $this->run($id, $userId, $instanceId);
    }

    /** @return array<string, mixed> */
    private function accessibleTemplate(string $id, string $userId, string $instanceId): array
    {
        $template = $this->store->find('template', $instanceId, $id);
        if ($template === null || !$this->store->templateAccess($instanceId, $template, $userId)) {
            throw self::notFound();
        }

        return $template;
    }

    /** @return array<string, mixed> */
    private function ownedTemplate(string $id, string $userId, string $instanceId, bool $allowTrashed = false): array
    {
        $template = $this->store->find('template', $instanceId, $id);
        if ($template === null || $template['owner_user_id'] !== $userId || (!$allowTrashed && $template['deleted_at'] !== null)) {
            throw self::notFound();
        }

        return $template;
    }

    /** @return array<string, mixed> */
    private function accessibleRun(string $id, string $userId, string $instanceId): array
    {
        $run = $this->store->find('run', $instanceId, $id);
        if ($run === null || !($this->store->runAccess($instanceId, $run, $userId) || $run['template_owner_user_id'] === $userId)) {
            throw self::notFound();
        }

        return $run;
    }

    /** @param array<string, mixed> $run */
    private static function mayManageRunTrash(array $run, string $userId): bool
    {
        return $run['started_by_user_id'] === $userId || $run['template_owner_user_id'] === $userId;
    }

    private static function notFound(): NotFoundHttpException
    {
        return new NotFoundHttpException('Checklist resource not found.');
    }
}
