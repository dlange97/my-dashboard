<?php

declare(strict_types=1);

namespace App\Validator;

use Symfony\Component\Validator\Constraint;

/**
 * The value must be a key of {@see \App\Shopping\ShoppingCategory} (null passes: "no category").
 *
 * A dedicated constraint, not `Choice`: nelmio would copy a `Choice` into the OpenAPI request schema as an
 * `enum`, and tightening a request property would be a breaking change for oasdiff (the enum is published
 * on the response models and on SuggestCategoryView instead).
 */
#[\Attribute(\Attribute::TARGET_PROPERTY | \Attribute::TARGET_METHOD)]
final class ShoppingCategoryKey extends Constraint
{
    public string $message = 'The value you selected is not a valid choice.';
}
