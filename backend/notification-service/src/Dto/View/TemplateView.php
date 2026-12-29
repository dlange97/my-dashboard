<?php

declare(strict_types=1);

namespace App\Dto\View;

use OpenApi\Attributes as OA;

/** Response model (OpenAPI only) of NotificationService::serializeTemplate(); kept in sync by ApiContractTest. */
#[OA\Schema(required: ['key', 'channels'])]
final class TemplateView
{
    #[OA\Property(example: 'resource-shared-note')]
    public string $key;
    /** @var array<string, mixed> */
    #[OA\Property(
        description: 'Per channel (`inbox`, `email`, `push`): `{enabled, title, body}`.',
        type: 'object',
        additionalProperties: new OA\AdditionalProperties(properties: [
            new OA\Property(property: 'enabled', type: 'boolean'),
            new OA\Property(property: 'title', type: 'string'),
            new OA\Property(property: 'body', type: 'string'),
        ], type: 'object'),
    )]
    public array $channels;
    #[OA\Property(format: 'date-time')]
    public ?string $updatedAt;
}
