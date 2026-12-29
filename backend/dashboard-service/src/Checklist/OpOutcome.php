<?php

declare(strict_types=1);

namespace App\Checklist;

/** Result of an operation that was not rejected: applied, noop (already in the target state) or conflict. */
final class OpOutcome
{
    public const APPLIED = 'applied';
    public const NOOP = 'noop';
    public const CONFLICT = 'conflict';

    /**
     * @param list<array{kind: string, entityType: string, entityId: string, templateId?: ?string, runId?: ?string, recipient?: ?string}> $changes
     * @param list<string> $createdIds ids inserted by this operation (dependency tracking)
     */
    public function __construct(
        public readonly string $status,
        public readonly array $changes = [],
        public readonly array $createdIds = [],
    ) {
    }
}
