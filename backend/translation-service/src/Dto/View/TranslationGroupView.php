<?php

declare(strict_types=1);

namespace App\Dto\View;

use OpenApi\Attributes as OA;

/** Response model (OpenAPI only) of TranslationService::serializeGrouped(); kept in sync by ApiContractTest. */
#[OA\Schema(required: ['translationKey', 'values'])]
final class TranslationGroupView
{
    public ?int $groupId;
    #[OA\Property(example: 'common.save')]
    public string $translationKey;
    /** @var array<string, string> */
    #[OA\Property(type: 'object', additionalProperties: new OA\AdditionalProperties(type: 'string'))]
    public array $values;
    /** @var array<string, int|null> */
    #[OA\Property(description: 'Row ID per locale.', type: 'object', additionalProperties: new OA\AdditionalProperties(type: 'integer', nullable: true))]
    public array $ids;
    #[OA\Property(format: 'date-time')]
    public ?string $createdAt;
    #[OA\Property(format: 'date-time')]
    public ?string $updatedAt;
}
