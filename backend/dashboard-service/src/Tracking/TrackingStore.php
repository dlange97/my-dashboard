<?php

declare(strict_types=1);

namespace App\Tracking;

use Doctrine\DBAL\ArrayParameterType;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\ParameterType;
use Symfony\Component\Uid\Uuid;

/**
 * All SQL of tracking. Every method that reads or writes tenant data takes the instance id and puts it into the WHERE
 * clause (SR-T19): the worker and the commands have no Doctrine instance filter. Times are stored in UTC.
 */
final class TrackingStore
{
    public function __construct(private readonly Connection $db)
    {
    }

    public static function now(string $modify = 'now'): string
    {
        return (new \DateTimeImmutable($modify, new \DateTimeZone('UTC')))->format('Y-m-d H:i:s');
    }

    public static function atom(mixed $value): ?string
    {
        return is_string($value) && $value !== '' ? (new \DateTimeImmutable($value, new \DateTimeZone('UTC')))->format(\DATE_ATOM) : null;
    }

    public static function month(): string
    {
        return substr(self::now(), 0, 7);
    }

    /**
     * @template T
     *
     * @param \Closure(): T $work
     *
     * @return T
     */
    public function transactional(\Closure $work): mixed
    {
        return $this->db->transactional(static fn () => $work());
    }

    // ─── Topics ───

    /** @return list<array<string, mixed>> */
    public function topics(string $instanceId, string $userId): array
    {
        return $this->db->fetchAllAssociative(
            'SELECT t.*, (SELECT COUNT(*) FROM tracking_result r WHERE r.instance_id = t.instance_id AND r.topic_id = t.id
                    AND r.kind <> \'list_page\' AND r.state <> \'hidden\' AND r.first_seen_at > COALESCE(s.seen_at, \'1970-01-01\')) AS new_count,
                (SELECT q.id FROM tracking_run q WHERE q.instance_id = t.instance_id AND q.topic_id = t.id ORDER BY q.created_at DESC, q.id DESC LIMIT 1) AS last_run_id
             FROM tracking_topic t LEFT JOIN tracking_topic_seen s ON s.topic_id = t.id AND s.user_id = :u
             WHERE t.instance_id = :i AND t.deleted_at IS NULL ORDER BY t.created_at DESC, t.id DESC',
            ['i' => $instanceId, 'u' => $userId],
        );
    }

    /** @return array<string, mixed>|null */
    public function topic(string $instanceId, string $id): ?array
    {
        return $this->db->fetchAssociative('SELECT * FROM tracking_topic WHERE instance_id = ? AND id = ? AND deleted_at IS NULL', [$instanceId, $id]) ?: null;
    }

    public function countTopics(string $instanceId): int
    {
        return (int) $this->db->fetchOne('SELECT COUNT(*) FROM tracking_topic WHERE instance_id = ? AND deleted_at IS NULL', [$instanceId]);
    }

    /** @param array<string, mixed> $filters */
    public function insertTopic(string $instanceId, string $type, string $name, array $filters, string $schedule, ?string $nextRunAt, string $userId): string
    {
        $id = Uuid::v7()->toRfc4122();
        $now = self::now();
        $this->db->insert('tracking_topic', [
            'id' => $id, 'instance_id' => $instanceId, 'type' => $type, 'name' => $name, 'filters' => json_encode($filters, JSON_THROW_ON_ERROR),
            'schedule' => $schedule, 'next_run_at' => $nextRunAt, 'created_by' => $userId, 'created_at' => $now, 'updated_at' => $now,
        ]);

        return $id;
    }

    /** @param array<string, mixed> $values */
    public function updateTopic(string $instanceId, string $id, int $version, array $values): bool
    {
        $set = [];
        foreach (array_keys($values) as $column) {
            $set[] = $column . ' = :' . $column;
        }

        return $this->db->executeStatement(
            'UPDATE tracking_topic SET ' . implode(', ', $set) . ', version = version + 1, updated_at = :now WHERE instance_id = :i AND id = :id AND version = :v AND deleted_at IS NULL',
            $values + ['now' => self::now(), 'i' => $instanceId, 'id' => $id, 'v' => $version],
        ) === 1;
    }

    public function softDeleteTopic(string $instanceId, string $id): void
    {
        $this->db->executeStatement('UPDATE tracking_topic SET deleted_at = ?, next_run_at = NULL WHERE instance_id = ? AND id = ? AND deleted_at IS NULL', [self::now(), $instanceId, $id]);
    }

    public function pauseTopicsOfUser(string $userId): void
    {
        $this->db->executeStatement("UPDATE tracking_topic SET next_run_at = NULL, paused_reason = 'author_deactivated' WHERE created_by = ?", [$userId]);
    }

    /** @return list<array{id: string, instance_id: string, schedule: string, next_run_at: string}> all instances: scheduler only */
    public function dueTopics(): array
    {
        /** @var list<array{id: string, instance_id: string, schedule: string, next_run_at: string}> $rows */
        $rows = $this->db->fetchAllAssociative(
            "SELECT id, instance_id, schedule, next_run_at FROM tracking_topic WHERE next_run_at <= ? AND deleted_at IS NULL AND paused_reason IS NULL AND schedule <> 'manual' ORDER BY next_run_at LIMIT 50",
            [self::now()],
        );

        return $rows;
    }

    /** SR-T13: moved forward BEFORE the message is sent, conditionally, so a topic is dispatched once. */
    public function claimSchedule(string $instanceId, string $id, string $expected, string $next): bool
    {
        return $this->db->executeStatement('UPDATE tracking_topic SET next_run_at = ? WHERE instance_id = ? AND id = ? AND next_run_at = ?', [$next, $instanceId, $id, $expected]) === 1;
    }

    public function topicFinished(string $instanceId, string $id, bool $ok, ?string $pauseReason): void
    {
        if ($ok) {
            $this->db->executeStatement('UPDATE tracking_topic SET last_run_at = ?, failure_count = 0, paused_reason = NULL WHERE instance_id = ? AND id = ?', [self::now(), $instanceId, $id]);

            return;
        }
        // MySQL evaluates SET from left to right: paused_reason sees the new failure_count.
        $this->db->executeStatement(
            'UPDATE tracking_topic SET last_run_at = :now, failure_count = failure_count + 1,
                paused_reason = COALESCE(:reason, IF(failure_count >= :max, \'repeated_failures\', paused_reason)) WHERE instance_id = :i AND id = :id',
            ['now' => self::now(), 'reason' => $pauseReason, 'max' => TrackingConfig::PAUSE_AFTER_FAILURES, 'i' => $instanceId, 'id' => $id],
        );
    }

    // ─── Runs ───

    /** Serializes run and topic creation of one instance, so the counted limits cannot be raced (SR-T10). */
    public function lockInstance(string $instanceId): void
    {
        $this->db->executeStatement('INSERT IGNORE INTO tracking_settings (instance_id, updated_at) VALUES (?, ?)', [$instanceId, self::now()]);
        $this->db->fetchOne('SELECT instance_id FROM tracking_settings WHERE instance_id = ? FOR UPDATE', [$instanceId]);
    }

    public function runsSince(string $instanceId, string $since, ?string $userId = null): int
    {
        $sql = 'SELECT COUNT(*) FROM tracking_run WHERE instance_id = ? AND created_at >= ?';

        return (int) ($userId === null
            ? $this->db->fetchOne($sql, [$instanceId, $since])
            : $this->db->fetchOne($sql . " AND requested_by = ? AND trigger_type = 'manual'", [$instanceId, $since, $userId]));
    }

    public function hasActiveRun(string $instanceId, string $topicId): bool
    {
        return (bool) $this->db->fetchOne('SELECT 1 FROM tracking_run WHERE instance_id = ? AND active_key = ?', [$instanceId, $topicId]);
    }

    public function insertRun(string $instanceId, string $topicId, string $trigger, ?string $userId): string
    {
        $id = Uuid::v7()->toRfc4122();
        $this->db->insert('tracking_run', [
            'id' => $id, 'instance_id' => $instanceId, 'topic_id' => $topicId, 'trigger_type' => $trigger, 'requested_by' => $userId,
            'status' => 'queued', 'active_key' => $topicId, 'created_at' => self::now(),
        ]);

        return $id;
    }

    /** SR-T09: exactly one consumer gets the run. */
    public function claimRun(string $id): bool
    {
        return $this->db->executeStatement("UPDATE tracking_run SET status = 'running', started_at = ? WHERE id = ? AND status = 'queued'", [self::now(), $id]) === 1;
    }

    /** @return array<string, mixed>|null by id alone: worker only, the instance of the row rules everything after */
    public function runForWorker(string $id): ?array
    {
        return $this->db->fetchAssociative('SELECT * FROM tracking_run WHERE id = ?', [$id]) ?: null;
    }

    /** @return array<string, mixed>|null */
    public function run(string $instanceId, string $id): ?array
    {
        return $this->db->fetchAssociative('SELECT * FROM tracking_run WHERE instance_id = ? AND id = ?', [$instanceId, $id]) ?: null;
    }

    /** @param array<string, mixed> $values */
    public function finishRun(string $instanceId, string $id, array $values): void
    {
        $this->db->update('tracking_run', $values + ['finished_at' => self::now(), 'active_key' => null], ['instance_id' => $instanceId, 'id' => $id]);
    }

    /** @return list<array<string, mixed>> runs that never finished, all instances: sweeper only */
    public function staleRuns(): array
    {
        return $this->db->fetchAllAssociative("SELECT * FROM tracking_run WHERE status IN ('queued', 'running') AND COALESCE(started_at, created_at) < ?", [self::now('-10 minutes')]);
    }

    public function cancelRunsOfInstance(string $instanceId): void
    {
        foreach (['tracking_result', 'tracking_run', 'tracking_topic_seen', 'tracking_topic', 'tracking_budget', 'tracking_provider_state', 'tracking_settings'] as $table) {
            $this->db->delete($table, ['instance_id' => $instanceId]);
        }
    }

    // ─── Money (SR-T08) ───

    public function reserve(string $instanceId, string $runId, int $micro, int $limitMicro): bool
    {
        return $this->transactional(function () use ($instanceId, $runId, $micro, $limitMicro): bool {
            $month = self::month();
            $this->db->executeStatement('INSERT IGNORE INTO tracking_budget (instance_id, month) VALUES (?, ?)', [$instanceId, $month]);
            $booked = $this->db->executeStatement(
                'UPDATE tracking_budget SET reserved_micro = reserved_micro + :x WHERE instance_id = :i AND month = :m AND reserved_micro + spent_micro + :x <= :limit',
                ['x' => $micro, 'i' => $instanceId, 'm' => $month, 'limit' => $limitMicro],
                ['x' => ParameterType::INTEGER, 'limit' => ParameterType::INTEGER],
            ) === 1;
            if ($booked) {
                $this->db->executeStatement('UPDATE tracking_run SET reserved_micro = ?, budget_month = ? WHERE instance_id = ? AND id = ?', [$micro, $month, $instanceId, $runId]);
            }

            return $booked;
        });
    }

    /** Releases the reservation of the run and books the real cost, exactly once (guarded by the reserved amount). */
    public function settle(string $instanceId, string $runId, int $costMicro): void
    {
        $this->transactional(function () use ($instanceId, $runId, $costMicro): void {
            $run = $this->db->fetchAssociative('SELECT reserved_micro, budget_month FROM tracking_run WHERE instance_id = ? AND id = ? FOR UPDATE', [$instanceId, $runId]);
            if ($run === false || (int) $run['reserved_micro'] === 0) {
                return;
            }
            $this->db->executeStatement(
                'UPDATE tracking_budget SET reserved_micro = GREATEST(0, reserved_micro - ?), spent_micro = spent_micro + ? WHERE instance_id = ? AND month = ?',
                [(int) $run['reserved_micro'], $costMicro, $instanceId, (string) $run['budget_month']],
            );
            $this->db->executeStatement('UPDATE tracking_run SET reserved_micro = 0, cost_micro = cost_micro + ? WHERE instance_id = ? AND id = ?', [$costMicro, $instanceId, $runId]);
        });
    }

    /** @return array{reserved: int, spent: int} */
    public function budget(string $instanceId): array
    {
        $row = $this->db->fetchAssociative('SELECT reserved_micro, spent_micro FROM tracking_budget WHERE instance_id = ? AND month = ?', [$instanceId, self::month()]);

        return ['reserved' => (int) ($row['reserved_micro'] ?? 0), 'spent' => (int) ($row['spent_micro'] ?? 0)];
    }

    // ─── Settings and provider state ───

    /** @return array{order: list<string>|null, limit: int|null, billed: list<string>} */
    public function settings(string $instanceId): array
    {
        $row = $this->db->fetchAssociative('SELECT provider_order, monthly_limit_micro, billed_providers FROM tracking_settings WHERE instance_id = ?', [$instanceId]) ?: [];
        /** @var list<string>|null $order */
        $order = is_string($row['provider_order'] ?? null) ? json_decode($row['provider_order'], true) : null;
        /** @var list<string> $billed */
        $billed = is_string($row['billed_providers'] ?? null) ? json_decode($row['billed_providers'], true) : [];

        return ['order' => $order, 'limit' => isset($row['monthly_limit_micro']) ? (int) $row['monthly_limit_micro'] : null, 'billed' => $billed];
    }

    /**
     * @param list<string> $order
     * @param list<string> $billed
     */
    public function saveSettings(string $instanceId, array $order, int $limitMicro, array $billed): void
    {
        $this->lockInstance($instanceId);
        $this->db->update('tracking_settings', ['provider_order' => json_encode($order, JSON_THROW_ON_ERROR), 'monthly_limit_micro' => $limitMicro, 'billed_providers' => json_encode($billed, JSON_THROW_ON_ERROR), 'updated_at' => self::now()], ['instance_id' => $instanceId]);
    }

    /** @return array<string, array<string, mixed>> by provider */
    public function providerStates(string $instanceId): array
    {
        $rows = $this->db->fetchAllAssociative('SELECT * FROM tracking_provider_state WHERE instance_id = ?', [$instanceId]);

        return array_column($rows, null, 'provider');
    }

    public function block(string $instanceId, string $provider, string $reason, string $until): void
    {
        $now = self::now();
        $this->db->executeStatement(
            'INSERT INTO tracking_provider_state (instance_id, provider, blocked_until, reason, updated_at) VALUES (?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE blocked_until = VALUES(blocked_until), reason = VALUES(reason), updated_at = VALUES(updated_at)',
            [$instanceId, $provider, $until, $reason, $now],
        );
    }

    /** Takes one call of a free quota; false when the day or month is used up. */
    public function consumeCall(string $instanceId, string $provider, ?int $perDay, ?int $perMonth): bool
    {
        return $this->transactional(function () use ($instanceId, $provider, $perDay, $perMonth): bool {
            $day = substr(self::now(), 0, 10);
            $month = self::month();
            $this->db->executeStatement('INSERT IGNORE INTO tracking_provider_state (instance_id, provider, updated_at) VALUES (?, ?, ?)', [$instanceId, $provider, self::now()]);
            $row = $this->db->fetchAssociative('SELECT day, day_count, month, month_count FROM tracking_provider_state WHERE instance_id = ? AND provider = ? FOR UPDATE', [$instanceId, $provider]);
            $dayCount = $row !== false && $row['day'] === $day ? (int) $row['day_count'] : 0;
            $monthCount = $row !== false && $row['month'] === $month ? (int) $row['month_count'] : 0;
            if (($perDay !== null && $dayCount >= $perDay) || ($perMonth !== null && $monthCount >= $perMonth)) {
                return false;
            }
            // updated_at is the time of the last block, not of the last call: it decides whether a newer key lifts it.
            $this->db->executeStatement(
                'UPDATE tracking_provider_state SET day = ?, day_count = ?, month = ?, month_count = ? WHERE instance_id = ? AND provider = ?',
                [$day, $dayCount + 1, $month, $monthCount + 1, $instanceId, $provider],
            );

            return true;
        });
    }

    // ─── Results ───

    /**
     * @param list<array<string, mixed>> $items from ResultFilter
     *
     * @return int number of new ones
     */
    public function saveResults(string $instanceId, string $topicId, string $runId, string $provider, array $items): int
    {
        $new = 0;
        $now = self::now();
        foreach ($items as $item) {
            // 1 = inserted, 2 = updated (MySQL); a price that is now unknown does not erase a known one.
            $affected = $this->db->executeStatement(
                'INSERT INTO tracking_result (id, instance_id, topic_id, url, url_hash, domain, title, kind, price, currency, area_m2, rooms, location, published_at, provider, state, first_seen_at, last_seen_at, first_run_id)
                 VALUES (:id, :i, :t, :url, :urlHash, :domain, :title, :kind, :price, :currency, :areaM2, :rooms, :location, :publishedAt, :provider, \'active\', :now, :now, :run)
                 ON DUPLICATE KEY UPDATE last_seen_at = VALUES(last_seen_at), price = COALESCE(VALUES(price), price), currency = COALESCE(VALUES(currency), currency),
                    area_m2 = COALESCE(VALUES(area_m2), area_m2), rooms = COALESCE(VALUES(rooms), rooms)',
                $item + ['id' => Uuid::v7()->toRfc4122(), 'i' => $instanceId, 't' => $topicId, 'provider' => $provider, 'now' => $now, 'run' => $runId],
            );
            if ($affected === 1) {
                ++$new;
            }
        }

        return $new;
    }

    /** @return array{items: list<array<string, mixed>>, total: int} */
    public function results(string $instanceId, string $topicId, string $userId, string $view, int $limit, int $offset): array
    {
        $where = 'r.instance_id = :i AND r.topic_id = :t AND r.kind <> \'list_page\' AND ' . match ($view) {
            'saved' => "r.state = 'saved'",
            'hidden' => "r.state = 'hidden'",
            'new' => "r.state <> 'hidden' AND r.first_seen_at > COALESCE((SELECT seen_at FROM tracking_topic_seen WHERE topic_id = :t AND user_id = :u), '1970-01-01')",
            default => "r.state <> 'hidden'",
        };
        $params = ['i' => $instanceId, 't' => $topicId, 'u' => $userId];

        return [
            'items' => $this->db->fetchAllAssociative(
                'SELECT r.*, r.first_seen_at > COALESCE((SELECT seen_at FROM tracking_topic_seen WHERE topic_id = :t AND user_id = :u), \'1970-01-01\') AS is_new
                 FROM tracking_result r WHERE ' . $where . ' ORDER BY r.first_seen_at DESC, r.id DESC LIMIT ' . $limit . ' OFFSET ' . $offset,
                $params,
            ),
            'total' => (int) $this->db->fetchOne('SELECT COUNT(*) FROM tracking_result r WHERE ' . $where, $params),
        ];
    }

    /** @return array{new: int, all: int, saved: int, hidden: int} */
    public function resultCounts(string $instanceId, string $topicId, string $userId): array
    {
        $row = $this->db->fetchAssociative(
            "SELECT COALESCE(SUM(r.state <> 'hidden' AND r.first_seen_at > COALESCE(s.seen_at, '1970-01-01')), 0) AS n, COALESCE(SUM(r.state <> 'hidden'), 0) AS a,
                    COALESCE(SUM(r.state = 'saved'), 0) AS s, COALESCE(SUM(r.state = 'hidden'), 0) AS h
             FROM tracking_result r LEFT JOIN tracking_topic_seen s ON s.topic_id = r.topic_id AND s.user_id = ?
             WHERE r.instance_id = ? AND r.topic_id = ? AND r.kind <> 'list_page'",
            [$userId, $instanceId, $topicId],
        ) ?: [];

        return ['new' => (int) ($row['n'] ?? 0), 'all' => (int) ($row['a'] ?? 0), 'saved' => (int) ($row['s'] ?? 0), 'hidden' => (int) ($row['h'] ?? 0)];
    }

    /** @return list<array<string, mixed>> */
    public function listPages(string $instanceId, string $topicId): array
    {
        return $this->db->fetchAllAssociative("SELECT *, 0 AS is_new FROM tracking_result WHERE instance_id = ? AND topic_id = ? AND kind = 'list_page' AND state <> 'hidden' ORDER BY last_seen_at DESC LIMIT 20", [$instanceId, $topicId]);
    }

    /** @return array<string, mixed>|null */
    public function result(string $instanceId, string $id): ?array
    {
        return $this->db->fetchAssociative(
            'SELECT r.*, 0 AS is_new FROM tracking_result r JOIN tracking_topic t ON t.id = r.topic_id AND t.instance_id = r.instance_id AND t.deleted_at IS NULL WHERE r.instance_id = ? AND r.id = ?',
            [$instanceId, $id],
        ) ?: null;
    }

    public function setResultState(string $instanceId, string $id, string $state): void
    {
        $this->db->executeStatement('UPDATE tracking_result SET state = ? WHERE instance_id = ? AND id = ?', [$state, $instanceId, $id]);
    }

    public function markSeen(string $instanceId, string $topicId, string $userId, string $upTo): void
    {
        $this->db->executeStatement(
            'INSERT INTO tracking_topic_seen (topic_id, user_id, instance_id, seen_at) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE seen_at = GREATEST(seen_at, VALUES(seen_at))',
            [$topicId, $userId, $instanceId, $upTo],
        );
    }

    // ─── Retention ───

    public function purge(): int
    {
        $old = self::now('-90 days');
        $count = (int) $this->db->executeStatement("DELETE FROM tracking_result WHERE state = 'active' AND last_seen_at < ?", [$old]);
        // Hidden ones stay as a hash only, so they do not come back.
        $this->db->executeStatement("UPDATE tracking_result SET url = '', domain = '', title = '', location = NULL, price = NULL, area_m2 = NULL, rooms = NULL WHERE state = 'hidden' AND last_seen_at < ?", [$old]);
        $this->db->executeStatement('UPDATE tracking_run SET suggestions_html = NULL WHERE created_at < ?', [self::now('-30 days')]);
        $count += (int) $this->db->executeStatement('DELETE FROM tracking_run WHERE created_at < ?', [self::now('-12 months')]);

        /** @var list<string> $trashed */
        $trashed = $this->db->fetchFirstColumn('SELECT id FROM tracking_topic WHERE deleted_at < ?', [self::now('-30 days')]);
        if ($trashed !== []) {
            foreach (['tracking_result' => 'topic_id', 'tracking_topic_seen' => 'topic_id', 'tracking_topic' => 'id'] as $table => $column) {
                $count += (int) $this->db->executeStatement('DELETE FROM ' . $table . ' WHERE ' . $column . ' IN (?)', [$trashed], [ArrayParameterType::STRING]);
            }
        }

        return $count;
    }
}
