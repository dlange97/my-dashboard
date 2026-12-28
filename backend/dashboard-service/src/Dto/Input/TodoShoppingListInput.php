<?php

declare(strict_types=1);

namespace App\Dto\Input;

use MyDashboard\Shared\Http\InputPayloadTrait;
use OpenApi\Attributes as OA;
use Symfony\Component\Validator\Constraints as Assert;

/** PUT /dashboard/todos/{id}/shopping-list */
#[OA\Schema(required: ['shoppingListId'])]
final class TodoShoppingListInput
{
    use InputPayloadTrait;

    #[Assert\NotNull]
    #[Assert\Positive]
    public ?int $shoppingListId;
}
