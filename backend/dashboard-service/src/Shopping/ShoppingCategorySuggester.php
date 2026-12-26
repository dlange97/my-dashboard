<?php

declare(strict_types=1);

namespace App\Shopping;

use App\Repository\ShoppingListProductRepository;

/**
 * Category suggestion for a product name: the caller's own history first, then the dictionary, else nothing.
 *
 * History = the newest {@see self::HISTORY_LIMIT} categorized products of the lists the caller OWNS in the
 * requested instance (decision 3): never other users' data, never lists merely shared with the caller.
 * The whole thing runs on the suggest endpoint only: write paths never call it (SR-12).
 */
final class ShoppingCategorySuggester
{
    public const HISTORY_LIMIT = 500;
    /** At least this many matching products, and at least this share for one category, make history `high`. */
    private const CONFIDENT_MIN_COUNT = 2;
    private const CONFIDENT_MIN_SHARE = 0.6;
    private const BUDGET_NANOSECONDS = 100_000_000;

    public function __construct(
        private readonly ShoppingListProductRepository $products,
        private readonly ShoppingCategoryClassifier $classifier,
        private readonly ProductNameNormalizer $normalizer,
    ) {
    }

    public function suggest(string $name, string $ownerId, string $instanceId): CategorySuggestion
    {
        $key = $this->normalizer->key($name);
        if ($key === '') {
            return CategorySuggestion::none();
        }

        $fromHistory = $this->fromHistory($key, $ownerId, $instanceId);
        if ($fromHistory !== null) {
            return $fromHistory;
        }

        $match = $this->classifier->classify($name);

        return $match === null
            ? CategorySuggestion::none()
            : CategorySuggestion::fromDictionary($match->category, $match->confident);
    }

    private function fromHistory(string $key, string $ownerId, string $instanceId): ?CategorySuggestion
    {
        $deadline = hrtime(true) + self::BUDGET_NANOSECONDS;

        /** @var array<string, int> $counts */
        $counts = [];
        $total = 0;
        foreach ($this->products->findRecentCategorizedByOwner($ownerId, $instanceId, self::HISTORY_LIMIT) as $row) {
            if (hrtime(true) > $deadline) {
                break;
            }
            $category = ShoppingCategory::canonicalKey($row['category']);
            if ($category === null || $this->normalizer->key($row['name']) !== $key) {
                continue;
            }
            $counts[$category] = ($counts[$category] ?? 0) + 1;
            ++$total;
        }

        if ($counts === []) {
            return null;
        }

        // Newest rows come first, so on a tie the category used most recently wins (stable sort).
        arsort($counts);
        $category = ShoppingCategory::tryFrom((string) array_key_first($counts));
        if ($category === null) {
            return null;
        }

        $top = (int) reset($counts);
        $confident = $total >= self::CONFIDENT_MIN_COUNT && ($top / $total) >= self::CONFIDENT_MIN_SHARE;

        return CategorySuggestion::fromHistory($category, $confident);
    }
}
