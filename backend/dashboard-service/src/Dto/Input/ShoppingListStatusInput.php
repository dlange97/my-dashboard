<?php

declare(strict_types=1);

namespace App\Dto\Input;

use MyDashboard\Shared\Http\InputPayloadTrait;
use OpenApi\Attributes as OA;
use Symfony\Component\Validator\Constraints as Assert;

/** PATCH /dashboard/shopping-lists/{id}/status. */
#[OA\Schema(required: ['status'])]
final class ShoppingListStatusInput
{
    use InputPayloadTrait;

    #[Assert\NotBlank]
    #[Assert\Choice(choices: ['active', 'archived'])]
    #[OA\Property(enum: ['active', 'archived'])]
    public ?string $status;
}
