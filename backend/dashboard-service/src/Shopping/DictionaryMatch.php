<?php

declare(strict_types=1);

namespace App\Shopping;

/** A dictionary hit: the winning category and whether the match is unambiguous (`confident`). */
final readonly class DictionaryMatch
{
    public function __construct(
        public ShoppingCategory $category,
        public bool $confident,
    ) {
    }
}
