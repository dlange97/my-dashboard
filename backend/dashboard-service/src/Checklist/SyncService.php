<?php

declare(strict_types=1);

namespace App\Checklist;

use Doctrine\DBAL\Exception\RetryableException;
use Doctrine\DBAL\Exception\UniqueConstraintViolationException;
use MyDashboard\Shared\Http\ProblemHttpException;
use Psr\EventDispatcher\EventDispatcherInterface;
use Psr\Log\LoggerInterface;
use Symfony\Component\Lock\LockFactory;

/**
 * `POST /dashboard/checklists/sync` (C0 4.2, SR-C1–C20). The batch is checked as a whole first (structure, limits,
 * cursor: 422/400, nothing applied), then every operation runs in seq order in its own transaction:
 * unsupported type → instance → idempotency → permission → envelope → dependency → access and apply. A rejected
 * operation never stops the batch (C0 4.5). Operations left when the time budget runs out get no result and are
 * listed in `deferred`; the client keeps them queued and the retry is idempotent.
 */
final class SyncService
{
    public const MAX_OPS = 200;
    public const MAX_RUN_STARTS = 10;
    public const MAX_POINTS = 2000;
    public const JSON_DEPTH = 16;
    public const CODE_BATCH_INVALID = 'batch_invalid';
    public const CODE_BATCH_TOO_LARGE = 'batch_too_large';
    public const CODE_SYNC_IN_PROGRESS = 'sync_in_progress';
    /** N1: a second sync of the same user waits this long (a sync runs at most about the time budget, 10 s). */
    public const SYNC_IN_PROGRESS_RETRY_AFTER = 2;
    /** TTL of the per-user lock for stores that expire locks (flock ignores it); above the FPM request timeout. */
    private const LOCK_TTL = 90.0;

    private const ENVELOPE = ['opId', 'deviceId', 'seq', 'instanceId', 'type', 'entityId', 'payload', 'expected', 'clientAt'];
    private const ATTEMPTS = 3;
    /** Codes whose result never carries the record (no existence oracle, SR-C7/SR-C23). */
    private const NO_CURRENT = [
        OpRejection::UNSUPPORTED_OP, OpRejection::INSTANCE_MISMATCH, OpRejection::NOT_FOUND, OpRejection::ACCESS_REVOKED,
        OpRejection::CONFLICT_ID, OpRejection::OP_ID_REUSED, OpRejection::DEPENDENCY_FAILED,
    ];
    /** Logged as security-relevant (SR-C26, without content). */
    private const NOTEWORTHY = [OpRejection::FORBIDDEN, OpRejection::OP_ID_REUSED, OpRejection::CONFLICT_ID, OpRejection::INSTANCE_MISMATCH, OpRejection::ACCESS_REVOKED];

    private float $timeBudget = 10.0;

    public function __construct(
        private readonly ChecklistStore $store,
        private readonly OpHandler $handler,
        private readonly ChangeLog $log,
        private readonly ChangeFeed $feed,
        private readonly EventDispatcherInterface $dispatcher,
        private readonly ChecklistRateLimiter $limiter,
        private readonly LoggerInterface $logger,
        private readonly LockFactory $locks,
    ) {
    }

    /** Tests only: a smaller budget makes `deferred` observable. */
    public function setTimeBudget(float $seconds): void
    {
        $this->timeBudget = $seconds;
    }

    /**
     * @param list<string> $permissions
     * @return array<string, mixed>
     */
    public function sync(string $body, string $userId, string $instanceId, array $permissions): array
    {
        // N1: one sync per user at a time, whatever the instance (non-blocking: the second one is refused at once,
        // before it spends any budget or a PHP-FPM worker on waiting). Released when the request ends, also on errors.
        $lock = $this->locks->createLock('checklist-sync:' . $userId, self::LOCK_TTL);
        if (!$lock->acquire(false)) {
            throw ChecklistRateLimiter::tooManyRequests('Another sync of this user is in progress.', self::CODE_SYNC_IN_PROGRESS, self::SYNC_IN_PROGRESS_RETRY_AFTER);
        }
        try {
            return $this->syncLocked($body, $userId, $instanceId, $permissions);
        } finally {
            $lock->release();
        }
    }

    /**
     * @param list<string> $permissions
     * @return array<string, mixed>
     */
    private function syncLocked(string $body, string $userId, string $instanceId, array $permissions): array
    {
        $started = microtime(true);
        $batch = self::decodeBatch($body);
        $cursor = $this->feed->decode($batch['cursor'], $userId, $instanceId);
        if ($cursor === null) {
            $this->limiter->consume(ChecklistRateLimiter::RESET, $userId, $instanceId); // SR-C15: full downloads
        }
        $ops = $batch['ops'];
        // C-SEC-03/N1: the budget counts operations per user (burst 1000, 600/min), not only requests (60/min × 200);
        // N2/N4: and at most 20000 per day.
        $this->limiter->consume(ChecklistRateLimiter::SYNC_OPS, $userId, $instanceId, count($ops));
        $this->limiter->consume(ChecklistRateLimiter::SYNC_OPS_DAILY, $userId, $instanceId, count($ops));
        // C-SEC-02: a lagging cursor is a catch-up; when that budget is spent the operations are still applied and
        // the changes wait (same cursor, hasMore), so a replayed old cursor cannot make every sync scan the log.
        $catchUpAllowed = $cursor === null || !$this->feed->isCatchUp($cursor, $instanceId)
            || $this->limiter->tryConsume(ChecklistRateLimiter::CATCH_UP, $userId, $instanceId);
        usort($ops, static fn(array $a, array $b): int => $a['seq'] <=> $b['seq']);

        $results = [];
        $deferred = [];
        $failed = [];
        foreach ($ops as $op) {
            if (microtime(true) - $started > $this->timeBudget) {
                $deferred[] = $op['opId'];
                continue;
            }
            $result = $this->process($op, $userId, $instanceId, $permissions, $failed);
            $results[] = $result;
            $this->dispatcher->dispatch(new ChecklistOpProcessed($op['opId'], $result['status'], $result['code'] ?? null));
        }

        $response = ['results' => $results] + ($catchUpAllowed
            ? $this->feed->page($userId, $instanceId, $cursor)
            : ['changes' => [], 'cursor' => $batch['cursor'], 'hasMore' => true]);
        if ($deferred !== []) {
            $response['deferred'] = $deferred;
        }

        return $response;
    }

    /**
     * Whole-request checks (C0 4.5, SR-C14): 422 lets the client split the batch; nothing is applied.
     *
     * @return array{cursor: ?string, ops: list<array<string, mixed>>}
     */
    public static function decodeBatch(string $body): array
    {
        $data = json_decode($body, true, self::JSON_DEPTH, JSON_INVALID_UTF8_SUBSTITUTE | JSON_BIGINT_AS_STRING);
        if (!is_array($data) || array_is_list($data) && $data !== []) {
            throw self::invalidBatch('The body must be a JSON object (at most ' . self::JSON_DEPTH . ' levels deep).');
        }
        foreach (array_keys($data) as $key) {
            if (!in_array($key, ['cursor', 'ops'], true)) {
                throw self::invalidBatch('Unknown member: only cursor and ops are allowed.');
            }
        }
        $cursor = $data['cursor'] ?? null;
        if ($cursor !== null && !is_string($cursor)) {
            throw self::invalidBatch('cursor must be a string or null.');
        }
        $ops = $data['ops'] ?? [];
        if (!is_array($ops) || !array_is_list($ops)) {
            throw self::invalidBatch('ops must be an array.');
        }
        if (count($ops) > self::MAX_OPS) {
            throw self::tooLarge(sprintf('At most %d operations per batch.', self::MAX_OPS));
        }

        $opIds = [];
        $seqs = [];
        $starts = 0;
        $points = 0;
        foreach ($ops as $i => $op) {
            if (!is_array($op) || array_is_list($op)) {
                throw self::invalidBatch(sprintf('ops[%d] must be an object.', $i));
            }
            if (!ChecklistInput::isUuidV7($op['opId'] ?? null)) {
                throw self::invalidBatch(sprintf('ops[%d].opId must be a lower-case UUID v7.', $i));
            }
            $seq = $op['seq'] ?? null;
            if (!is_int($seq) || $seq < 0) {
                throw self::invalidBatch(sprintf('ops[%d].seq must be a non-negative integer.', $i));
            }
            if (isset($opIds[$op['opId']]) || isset($seqs[$seq])) {
                throw self::invalidBatch(sprintf('ops[%d]: duplicate opId or seq in the batch.', $i));
            }
            $opIds[$op['opId']] = true;
            $seqs[$seq] = true;
            $type = $op['type'] ?? null;
            if ($type === ChecklistOpType::RunStart->value) {
                ++$starts;
            }
            if (in_array($type, [ChecklistOpType::RunStart->value, ChecklistOpType::TemplateCreate->value], true) && is_array($op['payload']['items'] ?? null)) {
                $points += count($op['payload']['items']);
            }
        }
        if ($starts > self::MAX_RUN_STARTS) {
            throw self::tooLarge(sprintf('At most %d run.start operations per batch.', self::MAX_RUN_STARTS));
        }
        if ($points > self::MAX_POINTS) {
            throw self::tooLarge(sprintf('At most %d items per batch.', self::MAX_POINTS));
        }

        /** @var list<array<string, mixed>> $ops */
        return ['cursor' => $cursor, 'ops' => $ops];
    }

    /**
     * @param array<string, mixed> $op
     * @param list<string>         $permissions
     * @param array<string, true>  $failed ids whose creation failed in this batch
     * @return array<string, mixed>
     */
    private function process(array $op, string $userId, string $instanceId, array $permissions, array &$failed): array
    {
        $opId = (string) $op['opId'];
        $type = is_string($op['type'] ?? null) ? ChecklistOpType::tryFrom($op['type']) : null;
        $hash = self::hash($op);
        if ($type === null) {
            return $this->reject($opId, $hash, $userId, $instanceId, null, new OpRejection(OpRejection::UNSUPPORTED_OP), null);
        }
        if (($op['instanceId'] ?? null) !== $instanceId) {
            return $this->reject($opId, $hash, $userId, $instanceId, $type, new OpRejection(OpRejection::INSTANCE_MISMATCH), null);
        }

        $stored = $this->stored($userId, $instanceId, $opId);
        if ($stored !== null) {
            return $this->replay($op, $type, $hash, $stored, $userId, $instanceId, $failed);
        }

        if (!in_array($type->permission(), $permissions, true)) {
            return $this->reject($opId, $hash, $userId, $instanceId, $type, new OpRejection(OpRejection::FORBIDDEN), $op);
        }

        try {
            $context = self::context($op, $type, $userId, $instanceId);
        } catch (OpRejection $rejection) {
            self::markFailed($type, $op, $failed, $rejection->reason);

            return $this->reject($opId, $hash, $userId, $instanceId, $type, $rejection, $op);
        }
        foreach (OpHandler::references($context) as $ref) {
            if (isset($failed[$ref])) {
                self::markFailed($type, $op, $failed, OpRejection::DEPENDENCY_FAILED);

                return $this->reject($opId, $hash, $userId, $instanceId, $type, new OpRejection(OpRejection::DEPENDENCY_FAILED), null);
            }
        }

        $db = $this->store->connection();
        for ($attempt = 1;; ++$attempt) {
            $db->beginTransaction();
            try {
                $outcome = $this->handler->handle($context);
                $this->log->append($instanceId, $outcome->changes, $userId, $context->now);
                $this->record($userId, $instanceId, $opId, $hash, $outcome->status, null);
                $db->commit();
                break;
            } catch (OpRejection $rejection) {
                $db->rollBack();
                self::markFailed($type, $op, $failed, $rejection->reason);

                return $this->reject($opId, $hash, $userId, $instanceId, $type, $rejection, $op);
            } catch (UniqueConstraintViolationException) {
                $db->rollBack(); // the same opId was applied concurrently (another tab or a retry)
                $stored = $this->stored($userId, $instanceId, $opId);
                if ($stored === null) {
                    throw new \LogicException('Sync operation id collision without a stored result.');
                }

                return $this->replay($op, $type, $hash, $stored, $userId, $instanceId, $failed);
            } catch (RetryableException $e) {
                $db->rollBack();
                if ($attempt >= self::ATTEMPTS) {
                    throw $e;
                }
                usleep(20000 * $attempt);
            } catch (\Throwable $e) {
                if ($db->isTransactionActive()) {
                    $db->rollBack();
                }
                throw $e;
            }
        }

        $result = ['opId' => $opId, 'status' => $outcome->status];
        if ($outcome->status === OpOutcome::CONFLICT) {
            $current = $this->feed->current($type->entityType(), $instanceId, $context->entityId, $userId);
            if ($current !== null) {
                $result['current'] = $current;
            }
        }

        return $result;
    }

    /**
     * @param array<string, mixed>                                   $op
     * @param array{op_hash: string, status: string, code: ?string} $stored
     * @param array<string, true>                                    $failed
     * @return array<string, mixed>
     */
    private function replay(array $op, ChecklistOpType $type, string $hash, array $stored, string $userId, string $instanceId, array &$failed): array
    {
        $opId = (string) $op['opId'];
        if (!hash_equals($stored['op_hash'], $hash)) {
            $this->notice($opId, $type, OpRejection::OP_ID_REUSED, $userId, $instanceId);

            return ['opId' => $opId, 'status' => 'rejected', 'code' => OpRejection::OP_ID_REUSED];
        }
        $result = ['opId' => $opId, 'status' => $stored['status']];
        if ($stored['code'] !== null) {
            $result['code'] = $stored['code'];
        }
        if ($stored['status'] === 'rejected') {
            self::markFailed($type, $op, $failed, (string) $stored['code']);
        }
        // SR-C6: the record comes from the CURRENT state and access, never from the stored result.
        if (in_array($stored['status'], ['conflict', 'rejected'], true) && !in_array($stored['code'], self::NO_CURRENT, true) && is_string($op['entityId'] ?? null)) {
            $current = $this->feed->current($type->entityType(), $instanceId, $op['entityId'], $userId);
            if ($current !== null) {
                $result['current'] = $current;
            }
        }

        return $result;
    }

    /**
     * @param array<string, mixed>|null $op the operation when the result may show the current record
     * @return array<string, mixed>
     */
    private function reject(string $opId, string $hash, string $userId, string $instanceId, ?ChecklistOpType $type, OpRejection $rejection, ?array $op): array
    {
        // C-SEC-L4: dependency_failed is a verdict about this batch only, not about the operation: it is not stored,
        // so a retry (with the dependency fixed) is processed again.
        if ($rejection->reason !== OpRejection::DEPENDENCY_FAILED) {
            try {
                $this->record($userId, $instanceId, $opId, $hash, 'rejected', $rejection->reason);
            } catch (UniqueConstraintViolationException) {
                // recorded concurrently: same answer
            }
        }
        if (in_array($rejection->reason, self::NOTEWORTHY, true)) {
            $this->notice($opId, $type, $rejection->reason, $userId, $instanceId);
        }

        $result = ['opId' => $opId, 'status' => 'rejected', 'code' => $rejection->reason];
        if ($rejection->violations !== []) {
            $result['violations'] = $rejection->violations;
        }
        if ($rejection->limit !== null) {
            $result['limit'] = $rejection->limit;
        }
        if ($type !== null && $op !== null && !in_array($rejection->reason, self::NO_CURRENT, true) && ChecklistInput::isUuidV7($op['entityId'] ?? null)) {
            $current = $this->feed->current($type->entityType(), $instanceId, (string) $op['entityId'], $userId);
            if ($current !== null) {
                $result['current'] = $current;
            }
        }

        return $result;
    }

    /**
     * @param array<string, mixed> $op
     */
    private static function context(array $op, ChecklistOpType $type, string $userId, string $instanceId): OpContext
    {
        ChecklistInput::allowOnly($op, self::ENVELOPE, 'op');
        $deviceId = $op['deviceId'] ?? null;
        if (!is_string($deviceId) || preg_match(ChecklistInput::UUID_ANY, $deviceId) !== 1) {
            throw OpRejection::invalid('op.deviceId', 'Must be a lower-case UUID.');
        }
        $entityId = ChecklistInput::uuidV7($op['entityId'] ?? null, 'op.entityId');
        $payload = ChecklistInput::object($op['payload'] ?? [], 'op.payload');
        $expected = array_key_exists('expected', $op) && $op['expected'] !== null ? ChecklistInput::object($op['expected'], 'op.expected') : null;

        return new OpContext(
            $type,
            (string) $op['opId'],
            $deviceId,
            $entityId,
            $payload,
            $expected,
            ChecklistInput::clientAt($op['clientAt'] ?? null, 'op.clientAt'),
            $userId,
            $instanceId,
            ChecklistStore::now(),
        );
    }

    /**
     * @param array<string, mixed> $op
     * @param array<string, true>  $failed
     */
    private static function markFailed(ChecklistOpType $type, array $op, array &$failed, string $reason): void
    {
        // C-SEC-L4: `conflict_id` means the id exists (own, foreign or trashed): later operations on it get their own
        // access decision (a foreign id answers not_found, as for a random id), instead of a batch-wide dependency_failed.
        if (!$type->isCreate() || $reason === OpRejection::CONFLICT_ID) {
            return;
        }
        if (is_string($op['entityId'] ?? null)) {
            $failed[$op['entityId']] = true;
        }
        foreach (['sections', 'items'] as $list) {
            foreach ((array) ($op['payload'][$list] ?? []) as $child) {
                if (is_array($child) && is_string($child['id'] ?? null)) {
                    $failed[$child['id']] = true;
                }
            }
        }
    }

    /**
     * SHA-256 of the canonical operation (type, entityId, payload, expected; keys sorted), SR-C6.
     *
     * @param array<string, mixed> $op
     */
    public static function hash(array $op): string
    {
        $canonical = [
            'type'     => $op['type'] ?? null,
            'entityId' => $op['entityId'] ?? null,
            'payload'  => self::sortKeys($op['payload'] ?? null),
            'expected' => self::sortKeys($op['expected'] ?? null),
        ];

        return hash('sha256', (string) json_encode($canonical, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRESERVE_ZERO_FRACTION | JSON_INVALID_UTF8_SUBSTITUTE));
    }

    private static function sortKeys(mixed $value): mixed
    {
        if (!is_array($value)) {
            return $value;
        }
        if (!array_is_list($value)) {
            ksort($value, SORT_STRING);
        }

        return array_map(self::sortKeys(...), $value);
    }

    /** @return array{op_hash: string, status: string, code: ?string}|null */
    private function stored(string $userId, string $instanceId, string $opId): ?array
    {
        $row = $this->store->connection()->fetchAssociative(
            'SELECT op_hash, status, code FROM checklist_sync_op WHERE user_id = ? AND instance_id = ? AND op_id = ?',
            [$userId, $instanceId, $opId],
        );

        return $row === false ? null : ['op_hash' => (string) $row['op_hash'], 'status' => (string) $row['status'], 'code' => $row['code'] === null ? null : (string) $row['code']];
    }

    private function record(string $userId, string $instanceId, string $opId, string $hash, string $status, ?string $code): void
    {
        $this->store->connection()->insert('checklist_sync_op', [
            'user_id' => $userId, 'instance_id' => $instanceId, 'op_id' => $opId, 'op_hash' => $hash,
            'status' => $status, 'code' => $code, 'created_at' => ChecklistStore::format(ChecklistStore::now()),
        ]);
    }

    private function notice(string $opId, ?ChecklistOpType $type, string $code, string $userId, string $instanceId): void
    {
        // SR-C25: ids, type and code only; never titles, texts, payload, expected or the cursor.
        $this->logger->notice('checklist_op_rejected', [
            'opId' => $opId, 'type' => $type?->value, 'code' => $code, 'userId' => $userId, 'instanceId' => $instanceId,
        ]);
    }

    private static function invalidBatch(string $message): ProblemHttpException
    {
        return new ProblemHttpException(422, $message, self::CODE_BATCH_INVALID);
    }

    private static function tooLarge(string $message): ProblemHttpException
    {
        return new ProblemHttpException(422, $message, self::CODE_BATCH_TOO_LARGE);
    }
}
