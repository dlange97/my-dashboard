<?php

declare(strict_types=1);

namespace App\Checklist;

/** One validated sync operation envelope plus the server-side facts it is applied with (SR-C9/SR-C20). */
final class OpContext
{
    /**
     * @param array<string, mixed>      $payload
     * @param array<string, mixed>|null $expected
     */
    public function __construct(
        public readonly ChecklistOpType $type,
        public readonly string $opId,
        public readonly string $deviceId,
        public readonly string $entityId,
        public readonly array $payload,
        public readonly ?array $expected,
        public readonly ?\DateTimeImmutable $clientAt,
        public readonly string $userId,
        public readonly string $instanceId,
        public readonly \DateTimeImmutable $now,
    ) {
    }
}
