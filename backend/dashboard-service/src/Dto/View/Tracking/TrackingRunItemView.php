<?php

declare(strict_types=1);

namespace App\Dto\View\Tracking;

use OpenApi\Attributes as OA;

/** One check in the history of a topic (OpenAPI only). */
#[OA\Schema(required: ['id', 'topicId', 'status', 'errorCode', 'provider', 'attempts', 'foundCount', 'newCount', 'rejectedCount', 'costUsd', 'trigger', 'createdAt', 'startedAt', 'finishedAt'])]
final class TrackingRunItemView
{
    public string $id;
    public string $topicId;
    #[OA\Property(enum: ['queued', 'running', 'succeeded', 'failed'])]
    public string $status;
    public ?string $errorCode;
    public ?string $provider;
    /** @var list<array{provider: string, outcome: string}> */
    #[OA\Property(description: 'Without `tracking.manage` or `integrations.manage` the outcome is only `ok` or `failed`.', type: 'array', items: new OA\Items(type: 'object', properties: [new OA\Property(property: 'provider', type: 'string'), new OA\Property(property: 'outcome', type: 'string')]))]
    public array $attempts;
    public int $foundCount;
    public int $newCount;
    public int $rejectedCount;
    #[OA\Property(description: 'Null without `tracking.manage` or `integrations.manage`.')]
    public ?float $costUsd;
    #[OA\Property(enum: ['manual', 'scheduled'])]
    public string $trigger;
    #[OA\Property(format: 'date-time')]
    public string $createdAt;
    #[OA\Property(format: 'date-time')]
    public ?string $startedAt;
    #[OA\Property(format: 'date-time')]
    public ?string $finishedAt;
}
