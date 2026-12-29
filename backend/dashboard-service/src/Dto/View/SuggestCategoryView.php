<?php

declare(strict_types=1);

namespace App\Dto\View;

use App\Shopping\ShoppingCategory;
use OpenApi\Attributes as OA;

/** Response model (OpenAPI only) of POST /dashboard/shopping-lists/suggest-category; exactly these three members (SR-4). */
#[OA\Schema(required: ['category', 'source', 'confidence'])]
final class SuggestCategoryView
{
    #[OA\Property(description: 'Suggested category key or null (no suggestion).', enum: ShoppingCategory::VALUES, nullable: true)]
    public ?string $category;

    #[OA\Property(description: 'Where the suggestion comes from: the caller\'s own history, the built-in dictionary or none.', enum: ['history', 'dictionary', 'none'])]
    public string $source;

    #[OA\Property(enum: ['high', 'low'])]
    public string $confidence;
}
