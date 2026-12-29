<?php

declare(strict_types=1);

namespace App\Dto\Input;

use MyDashboard\Shared\Http\InputPayloadTrait;
use OpenApi\Attributes as OA;
use Symfony\Component\Validator\Constraints as Assert;

/** PUT|PATCH /dashboard/todos/{id}: only the sent fields change. */
final class TodoUpdateInput
{
    use InputPayloadTrait;

    #[Assert\NotBlank(allowNull: true)]
    #[Assert\Length(max: 500)]
    public ?string $text;

    public ?bool $done;

    #[OA\Property(format: 'date', example: '2026-12-31', nullable: true)]
    public ?string $dueDate;
}
