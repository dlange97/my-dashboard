<?php

declare(strict_types=1);

namespace App\Dto\Input;

use MyDashboard\Shared\Http\InputPayloadTrait;
use OpenApi\Attributes as OA;
use Symfony\Component\Validator\Constraints as Assert;

/** POST /dashboard/todos. */
#[OA\Schema(required: ['text'])]
final class TodoCreateInput
{
    use InputPayloadTrait;

    #[Assert\NotBlank]
    #[Assert\Length(max: 500)]
    public ?string $text;

    #[OA\Property(format: 'date', example: '2026-12-31', nullable: true)]
    public ?string $dueDate;
}
