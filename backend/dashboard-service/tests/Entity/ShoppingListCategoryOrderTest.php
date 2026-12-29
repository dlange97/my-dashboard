<?php

declare(strict_types=1);

namespace App\Tests\Entity;

use App\Entity\ShoppingList;
use App\Shopping\CategoryOrderRules;
use App\Shopping\ShoppingCategory;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Validator\Validation;

final class ShoppingListCategoryOrderTest extends TestCase
{
    public function testSetterKeepsOnlyKnownUniqueKeysInOrder(): void
    {
        $list = new ShoppingList();

        self::assertNull($list->getCategoryOrder());
        self::assertSame(['meat', 'dairy'], $list->setCategoryOrder(['meat', 'dairy', 'meat', 'nope', 'Dairy'])->getCategoryOrder());
        self::assertNull($list->setCategoryOrder([])->getCategoryOrder(), 'empty = default order');
        self::assertNull($list->setCategoryOrder(['nope'])->getCategoryOrder());
        self::assertNull($list->setCategoryOrder(null)->getCategoryOrder());
        self::assertSame(ShoppingCategory::values(), $list->setCategoryOrder(ShoppingCategory::values())->getCategoryOrder());
    }

    public function testCategoryKeyHelper(): void
    {
        self::assertSame('dairy', ShoppingCategory::canonicalKey('dairy'));
        self::assertSame('other', ShoppingCategory::canonicalKey('other'));
        foreach ([null, '', 'Dairy', ' dairy', 'Nabiał', 5, ['dairy'], true] as $value) {
            self::assertNull(ShoppingCategory::canonicalKey($value), var_export($value, true));
        }
    }

    public function testRulesAcceptOrReportWithoutThrowing(): void
    {
        $validator = Validation::createValidator();
        $check = static function (mixed $value) use ($validator): int {
            $violations = $validator->validate($value, new \Symfony\Component\Validator\Constraints\Callback(
                static fn(mixed $v, \Symfony\Component\Validator\Context\ExecutionContextInterface $c) => CategoryOrderRules::validate($v, $c, 'order'),
            ));

            return count($violations);
        };

        self::assertSame(0, $check(null));
        self::assertSame(0, $check([]));
        self::assertSame(0, $check(['dairy', 'meat']));
        self::assertGreaterThan(0, $check(['dairy', 'dairy']));
        self::assertGreaterThan(0, $check(['a' => 'dairy']));
        self::assertGreaterThan(0, $check('dairy'));
        self::assertGreaterThan(0, $check(array_fill(0, 50_000, 'dairy')));
    }
}
