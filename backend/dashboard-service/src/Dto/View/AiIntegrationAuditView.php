<?php

declare(strict_types=1);

namespace App\Dto\View;

use OpenApi\Attributes as OA;

/** Response model (OpenAPI only) of one audit row (SR-11). Never contains a key. */
#[OA\Schema(required: ['id', 'occurredAt', 'actorUserId', 'action', 'provider', 'requestId'])]
final class AiIntegrationAuditView
{
    public string $id;
    #[OA\Property(format: 'date-time')]
    public string $occurredAt;
    public ?string $actorUserId;
    #[OA\Property(enum: ['created', 'key_replaced', 'enabled', 'disabled', 'model_changed', 'deleted'])]
    public string $action;
    #[OA\Property(enum: ['gemini', 'openai', 'anthropic', 'tavily', 'exa', 'brave'])]
    public string $provider;
    public ?string $requestId;
}
