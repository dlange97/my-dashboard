<?php

declare(strict_types=1);

namespace App\Dto\View;

use App\Shopping\ShoppingCategory;
use OpenApi\Attributes as OA;

/** Response model (OpenAPI only) of ShoppingListService::serializeProduct(); kept in sync by ViewContractTest. */
#[OA\Schema(required: ['id', 'name', 'qty', 'bought', 'position'])]
final class ProductView
{
    public int $id;
    public string $name;
    public int $qty;
    public ?string $weight;
    #[OA\Property(description: 'Category key; legacy free-text values are exposed as null.', enum: ShoppingCategory::VALUES, nullable: true)]
    public ?string $category;
    public bool $bought;
    public int $position;
    public ?string $createdBy;
}
