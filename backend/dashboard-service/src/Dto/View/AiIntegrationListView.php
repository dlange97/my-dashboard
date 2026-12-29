<?php

declare(strict_types=1);

namespace App\Dto\View;

use OpenApi\Attributes as OA;

/** Response model (OpenAPI only) of GET /dashboard/settings/ai-integrations. */
#[OA\Schema(required: ['items', 'encryptionAvailable'])]
final class AiIntegrationListView
{
    /** @var list<AiIntegrationView> */
    #[OA\Property(type: 'array', items: new OA\Items(ref: '#/components/schemas/AiIntegrationView'), description: 'Always one entry per vendor, configured or not.')]
    public array $items;

    #[OA\Property(description: 'False when the server has no usable encryption key: saving is then answered with 503.')]
    public bool $encryptionAvailable;
}
