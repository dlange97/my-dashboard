<?php

declare(strict_types=1);

namespace App\Dto\View\Checklist;

use OpenApi\Attributes as OA;

/** One queued operation (C0 4.2 point 2). Unknown members are `validation_failed`, an unknown type `unsupported_op`. */
#[OA\Schema(required: ['opId', 'deviceId', 'seq', 'instanceId', 'type', 'entityId', 'payload', 'clientAt'])]
final class ChecklistOperationView
{
    #[OA\Property(description: 'Lower-case UUID v7, unique per (user, instance); the idempotency key (90 days).', format: 'uuid')]
    public string $opId;
    #[OA\Property(description: 'Random id of the installation (lower-case UUID).', format: 'uuid')]
    public string $deviceId;
    #[OA\Property(description: 'Increasing per device; the batch is applied in seq order.', minimum: 0)]
    public int $seq;
    #[OA\Property(format: 'uuid')]
    public string $instanceId;
    #[OA\Property(enum: [
        'template.create', 'template.update', 'template.delete', 'section.create', 'section.update', 'section.move', 'section.delete',
        'item.create', 'item.update', 'item.move', 'item.delete', 'run.start', 'run.update', 'run.complete', 'run.abandon', 'run.reopen',
        'run.delete', 'run_item.set_state', 'run_item.create', 'run_item.update', 'run_item.delete',
    ])]
    public string $type;
    #[OA\Property(description: 'Lower-case UUID v7 of the record (created by the client for *.create and run.start).', format: 'uuid')]
    public string $entityId;
    /** @var array<string, mixed> */
    #[OA\Property(description: 'Changed fields only; members per type are listed in the description of POST /dashboard/checklists/sync.', type: 'object', additionalProperties: true)]
    public array $payload;
    /** @var array<string, mixed>|null */
    #[OA\Property(description: 'Values the client saw before the change; required for every changed field of *.update, set_state and run status ops.', type: 'object', additionalProperties: true, nullable: true)]
    public ?array $expected;
    #[OA\Property(description: 'Device time, informational only (SR-C20).', format: 'date-time')]
    public string $clientAt;
}
