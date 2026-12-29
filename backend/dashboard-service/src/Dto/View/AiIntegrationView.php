<?php

declare(strict_types=1);

namespace App\Dto\View;

use OpenApi\Attributes as OA;

/**
 * Response model (OpenAPI only) of AiIntegrationService::view(). A WHITE LIST (SR-7): no key, no ciphertext,
 * no key version, no key length. `keyLast4` is the last four characters of a key of at least 20 characters.
 */
#[OA\Schema(required: ['provider', 'label', 'configured', 'enabled', 'keyLast4', 'model', 'updatedAt'])]
final class AiIntegrationView
{
    #[OA\Property(enum: ['gemini', 'openai', 'anthropic', 'tavily', 'exa', 'brave'])]
    public string $provider;
    public string $label;
    public bool $configured;
    public bool $enabled;
    public ?string $keyLast4;
    public ?string $model;
    #[OA\Property(format: 'date-time')]
    public ?string $updatedAt;
}
