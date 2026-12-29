<?php

declare(strict_types=1);

namespace MyDashboard\Shared\OpenApi;

use OpenApi\Attributes as OA;

/** Documentation model of one field error inside a Problem (contract K2). */
#[OA\Schema(schema: 'Violation', required: ['propertyPath', 'message'])]
final class Violation
{
    #[OA\Property(description: 'Request field (dot path); empty for the whole payload.', example: 'title')]
    public string $propertyPath;

    #[OA\Property(example: 'This value should not be blank.')]
    public string $message;
}
