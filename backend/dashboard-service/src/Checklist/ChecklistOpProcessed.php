<?php

declare(strict_types=1);

namespace App\Checklist;

/**
 * Dispatched after each sync operation, outside its transaction. Tests use it to change access between two
 * operations of one batch (SR-C5); production has no listener.
 */
final class ChecklistOpProcessed
{
    public function __construct(
        public readonly string $opId,
        public readonly string $status,
        public readonly ?string $code,
    ) {
    }
}
