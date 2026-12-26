<?php

declare(strict_types=1);

namespace App\Tests\Shopping;

use App\Shopping\ShoppingCategory;
use Nelmio\ApiDocBundle\ApiDocGenerator;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;

/**
 * One list of categories everywhere (decision 6): PHP enum = constant used in attributes = generated OpenAPI
 * = committed OpenAPI = frontend list. The files outside the service directory are checked when present
 * (CI checks out the whole monorepo; the dev container mounts only the service).
 */
final class ShoppingCategoryParityTest extends KernelTestCase
{
    public function testEnumAndItsConstantAgree(): void
    {
        self::assertSame(ShoppingCategory::VALUES, ShoppingCategory::values());
        self::assertCount(12, ShoppingCategory::VALUES);
        self::assertSame(ShoppingCategory::MAX_ORDER_ITEMS, count(ShoppingCategory::cases()));
    }

    public function testGeneratedOpenApiEnumsEqualThePhpEnum(): void
    {
        $spec = $this->generatedSpec();

        $enums = [
            'ProductView.category' => $spec['components']['schemas']['ProductView']['properties']['category']['enum'] ?? null,
            'ShoppingListView.categoryOrder' => $spec['components']['schemas']['ShoppingListView']['properties']['categoryOrder']['items']['enum'] ?? null,
            'ShoppingListCreateInput.categoryOrder' => $spec['components']['schemas']['ShoppingListCreateInput']['properties']['categoryOrder']['items']['enum'] ?? null,
            'ShoppingListUpdateInput.categoryOrder' => $spec['components']['schemas']['ShoppingListUpdateInput']['properties']['categoryOrder']['items']['enum'] ?? null,
            'SuggestCategoryView.category' => $spec['components']['schemas']['SuggestCategoryView']['properties']['category']['enum'] ?? null,
        ];
        foreach ($enums as $where => $enum) {
            self::assertSame(ShoppingCategory::values(), $enum, $where);
        }

        self::assertSame(12, $spec['components']['schemas']['ShoppingListView']['properties']['categoryOrder']['maxItems']);
        self::assertTrue($spec['components']['schemas']['ShoppingListView']['properties']['categoryOrder']['uniqueItems']);
        self::assertSame(100, $spec['components']['schemas']['SuggestCategoryInput']['properties']['name']['maxLength']);
        self::assertSame(['category', 'source', 'confidence'], $spec['components']['schemas']['SuggestCategoryView']['required']);
        self::assertSame(['history', 'dictionary', 'none'], $spec['components']['schemas']['SuggestCategoryView']['properties']['source']['enum']);
        self::assertSame(['high', 'low'], $spec['components']['schemas']['SuggestCategoryView']['properties']['confidence']['enum']);

        $operation = $spec['paths']['/dashboard/shopping-lists/suggest-category']['post'] ?? null;
        self::assertIsArray($operation);
        foreach (['200', '400', '401', '403', '422', '429'] as $code) {
            self::assertArrayHasKey($code, $operation['responses'], $code);
        }
    }

    public function testCommittedOpenApiMatchesTheGeneratedOne(): void
    {
        $committed = __DIR__ . '/../../../../docs/openapi/dashboard.json';
        if (!is_file($committed)) {
            self::markTestSkipped('docs/openapi is not mounted in this environment (checked in CI).');
        }

        self::assertSame(
            $this->generatedSpec(),
            json_decode((string) file_get_contents($committed), true, 512, JSON_THROW_ON_ERROR),
            'docs/openapi/dashboard.json is out of date: regenerate it with nelmio:apidoc:dump --env=test.',
        );
    }

    public function testFrontendCategoryListEqualsThePhpEnum(): void
    {
        $file = __DIR__ . '/../../../../frontend/src/utils/shoppingCategories.js';
        if (!is_file($file)) {
            self::markTestSkipped('frontend is not mounted in this environment (checked in CI).');
        }

        self::assertSame(1, preg_match('/export const CATEGORIES = Object\.freeze\(\[(.*?)\]\)/s', (string) file_get_contents($file), $match));
        preg_match_all('/"([a-z]+)"/', $match[1], $keys);
        self::assertSame(ShoppingCategory::values(), $keys[1]);
    }

    /** @return array<string, mixed> */
    private function generatedSpec(): array
    {
        self::bootKernel();
        /** @var ApiDocGenerator $generator */
        $generator = static::getContainer()->get('nelmio_api_doc.generator.default');

        /** @var array<string, mixed> $spec */
        $spec = json_decode($generator->generate()->toJson(), true, 512, JSON_THROW_ON_ERROR);

        return $spec;
    }
}
