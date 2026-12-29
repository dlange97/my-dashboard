<?php

declare(strict_types=1);

namespace App\Dto\Input;

use MyDashboard\Shared\Http\InputPayloadTrait;
use OpenApi\Attributes as OA;
use Symfony\Component\Validator\Constraints as Assert;

/** PUT /dashboard/todos/{id}/checklist-run */
#[OA\Schema(required: ['checklistRunId'])]
final class TodoChecklistRunInput
{
    use InputPayloadTrait;

    #[Assert\NotBlank]
    #[Assert\Uuid]
    #[OA\Property(format: 'uuid')]
    public ?string $checklistRunId;
}
