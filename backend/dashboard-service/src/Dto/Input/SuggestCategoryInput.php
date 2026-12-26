<?php

declare(strict_types=1);

namespace App\Dto\Input;

use OpenApi\Attributes as OA;
use Symfony\Component\Validator\Constraints as Assert;

/** POST /dashboard/shopping-lists/suggest-category: the product name travels in the body, never in the URL (SR-13). */
#[OA\Schema(required: ['name'])]
final class SuggestCategoryInput
{
    #[Assert\NotBlank(normalizer: 'trim')]
    #[Assert\Length(min: 1, max: 100, normalizer: 'trim')]
    #[Assert\Regex(pattern: '/\p{Cc}/u', message: 'This value should not contain control characters.', match: false)]
    #[OA\Property(description: 'Product name (1-100 characters after trimming, no control characters).', example: 'mleko 2%', minLength: 1, maxLength: 100)]
    public ?string $name = null;
}
