<?php

declare(strict_types=1);

namespace App\Checklist;

/**
 * A sync operation that is not applied (`status: rejected`). Carries a stable code only; violations name the field
 * and the limit, never the value (SR-C25).
 */
final class OpRejection extends \RuntimeException
{
    public const UNSUPPORTED_OP = 'unsupported_op';
    public const INSTANCE_MISMATCH = 'instance_mismatch';
    public const VALIDATION_FAILED = 'validation_failed';
    public const NOT_FOUND = 'not_found';
    public const ACCESS_REVOKED = 'access_revoked';
    public const FORBIDDEN = 'forbidden';
    public const DELETED = 'deleted';
    public const CONFLICT_ID = 'conflict_id';
    public const OP_ID_REUSED = 'op_id_reused';
    public const DEPENDENCY_FAILED = 'dependency_failed';
    public const LIMIT_EXCEEDED = 'limit_exceeded';
    public const RUN_NOT_IN_PROGRESS = 'run_not_in_progress';
    public const NOT_AD_HOC = 'not_ad_hoc';

    public const CODES = [
        self::UNSUPPORTED_OP, self::INSTANCE_MISMATCH, self::VALIDATION_FAILED, self::NOT_FOUND, self::ACCESS_REVOKED,
        self::FORBIDDEN, self::DELETED, self::CONFLICT_ID, self::OP_ID_REUSED, self::DEPENDENCY_FAILED,
        self::LIMIT_EXCEEDED, self::RUN_NOT_IN_PROGRESS, self::NOT_AD_HOC,
    ];

    /** Sub-types of `limit_exceeded` (UX A8). */
    public const LIMITS = ['templates', 'sections', 'items', 'activeRuns', 'runHistory', 'dailyStarts', 'adHoc', 'runItems', 'recipients'];

    /**
     * @param list<array{propertyPath: string, message: string, max?: int, min?: int}> $violations
     */
    public function __construct(
        public readonly string $reason,
        public readonly array $violations = [],
        public readonly ?string $limit = null,
    ) {
        parent::__construct($reason);
    }

    public static function invalid(string $propertyPath, string $message, ?int $max = null, ?int $min = null): self
    {
        $violation = ['propertyPath' => $propertyPath, 'message' => $message];
        if ($max !== null) {
            $violation['max'] = $max;
        }
        if ($min !== null) {
            $violation['min'] = $min;
        }

        return new self(self::VALIDATION_FAILED, [$violation]);
    }

    public static function limit(string $limit): self
    {
        return new self(self::LIMIT_EXCEEDED, [], $limit);
    }
}
