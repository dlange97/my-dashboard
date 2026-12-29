<?php

declare(strict_types=1);

namespace App\Shopping;

use Symfony\Component\Validator\Context\ExecutionContextInterface;

/**
 * Strict validation of a `categoryOrder` payload (SR-9): a list of at most 12 unique, string keys of
 * {@see ShoppingCategory}. Reports violations (422), never throws; stops early on oversized input.
 */
final class CategoryOrderRules
{
    public static function validate(mixed $value, ExecutionContextInterface $context, string $path = 'categoryOrder'): void
    {
        if ($value === null) {
            return;
        }

        if (!is_array($value) || !array_is_list($value)) {
            $context->buildViolation('This value should be a list of category keys.')->atPath($path)->addViolation();

            return;
        }

        if (count($value) > ShoppingCategory::MAX_ORDER_ITEMS) {
            $context->buildViolation('This collection should contain {{ limit }} elements or less.')
                ->setParameter('{{ limit }}', (string) ShoppingCategory::MAX_ORDER_ITEMS)
                ->atPath($path)
                ->addViolation();

            return;
        }

        $seen = [];
        foreach ($value as $index => $item) {
            $itemPath = sprintf('%s[%d]', $path, $index);
            if (!is_string($item)) {
                $context->buildViolation('This value should be of type string.')->atPath($itemPath)->addViolation();
                continue;
            }
            if (ShoppingCategory::tryFrom($item) === null) {
                $context->buildViolation('The value you selected is not a valid choice.')->atPath($itemPath)->addViolation();
                continue;
            }
            if (isset($seen[$item])) {
                $context->buildViolation('This collection should contain only unique elements.')->atPath($itemPath)->addViolation();
                continue;
            }
            $seen[$item] = true;
        }
    }
}
