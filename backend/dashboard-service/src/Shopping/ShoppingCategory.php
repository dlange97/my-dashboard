<?php

declare(strict_types=1);

namespace App\Shopping;

/**
 * Single source of truth for shopping categories (decision 6 of the category feature).
 *
 * Used by the DTO/entity `Choice` constraints, the classifier, `categoryOrder` validation and the
 * OpenAPI documentation (kept in sync by ShoppingCategoryParityTest). Frontends keep the same list.
 * "Other" (no category) is stored canonically as NULL; `other` stays a valid key.
 */
enum ShoppingCategory: string
{
    case Dairy = 'dairy';
    case Meat = 'meat';
    case Fruits = 'fruits';
    case Vegetables = 'vegetables';
    case Bakery = 'bakery';
    case Beverages = 'beverages';
    case Snacks = 'snacks';
    case Frozen = 'frozen';
    case Spices = 'spices';
    case Household = 'household';
    case Hygiene = 'hygiene';
    case Other = 'other';

    /**
     * The same keys as a constant expression, for OpenAPI attributes (`enum:`), which cannot call methods.
     * ShoppingCategoryParityTest keeps it equal to the cases.
     */
    public const VALUES = [
        'dairy', 'meat', 'fruits', 'vegetables', 'bakery', 'beverages',
        'snacks', 'frozen', 'spices', 'household', 'hygiene', 'other',
    ];

    /** Maximum number of keys in a `categoryOrder` (one per category). */
    public const MAX_ORDER_ITEMS = 12;

    /** @return list<string> */
    public static function values(): array
    {
        return array_map(static fn(self $case): string => $case->value, self::cases());
    }

    /**
     * The key when it is a valid category, otherwise null. Legacy rows hold free text (SR-8):
     * they stay in the database but are exposed as "no category".
     */
    public static function canonicalKey(mixed $value): ?string
    {
        return is_string($value) ? self::tryFrom($value)?->value : null;
    }
}
