<?php

declare(strict_types=1);

namespace App\Tests\Shopping;

use App\Shopping\ProductNameNormalizer;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

final class ProductNameNormalizerTest extends TestCase
{
    /** @return iterable<string, array{string, string}> */
    public static function keyProvider(): iterable
    {
        yield 'lower case' => ['MLEKO', 'mlek'];
        yield 'polish diacritics' => ['Żółć gęsia', 'zolc gesi'];
        yield 'l with stroke' => ['Łosoś', 'los'];
        yield 'quantity and unit glued' => ['Mleko 500ml', 'mlek'];
        yield 'quantity and unit separated' => ['mleko 2 l', 'mlek'];
        yield 'decimal quantity' => ['mleko 1,5l', 'mlek'];
        yield 'percent' => ['mleko 3.2%', 'mlek'];
        yield 'multiplied pack' => ['jogurt 4x125g', 'jogurt'];
        yield 'unit only' => ['kg', ''];
        yield 'digits only' => ['12345', ''];
        yield 'brand with digit kept' => ['7up', '7up'];
        yield 'function words dropped' => ['pasta do zębów', 'past zebow'];
        yield 'punctuation' => ['  mleko,  (świeże)!! ', 'mlek swiez'];
        yield 'empty' => ['', ''];
        yield 'only symbols' => ['!!! ??? ###', ''];
    }

    #[DataProvider('keyProvider')]
    public function testKey(string $input, string $expected): void
    {
        self::assertSame($expected, (new ProductNameNormalizer())->key($input));
    }

    /** @return iterable<string, array{string, string}> */
    public static function samePairs(): iterable
    {
        yield 'mleko / mleka' => ['mleko', 'mleka'];
        yield 'jabłka / jablka' => ['jabłka', 'jablka'];
        yield 'jabłko / jabłka' => ['jabłko', 'Jabłka'];
        yield 'jogurt / jogurty' => ['jogurt', 'jogurty'];
        yield 'jogurt / jogurtami' => ['jogurt', 'jogurtami'];
        yield 'apple / apples' => ['apple', 'apples'];
        yield 'egg / eggs' => ['egg', 'eggs'];
        yield 'tomato / tomatoes' => ['tomato', 'tomatoes'];
        yield 'berry / berries' => ['berry', 'berries'];
        yield 'ser / sery' => ['ser', 'sery'];
        yield 'NFC / NFD' => ["za\u{017C}\u{00F3}\u{0142}\u{0107}", "zaz\u{0307}o\u{0301}\u{0142}c\u{0301}"];
        yield 'zero width inside' => ['mleko', "ml\u{200B}eko"];
        yield 'bidi override' => ['mleko', "\u{202E}mleko"];
        yield 'quantity noise' => ['Mleko 3,2% 1 l', 'mleko'];
    }

    #[DataProvider('samePairs')]
    public function testSingularAndPluralAndEncodingVariantsShareAKey(string $a, string $b): void
    {
        $normalizer = new ProductNameNormalizer();

        self::assertNotSame('', $normalizer->key($a));
        self::assertSame($normalizer->key($a), $normalizer->key($b));
    }

    public function testDifferentProductsHaveDifferentKeys(): void
    {
        $normalizer = new ProductNameNormalizer();

        self::assertNotSame($normalizer->key('mleko'), $normalizer->key('masło'));
        self::assertNotSame($normalizer->key('mleko owsiane'), $normalizer->key('mleko'));
    }

    public function testInvalidUtf8YieldsNoTokens(): void
    {
        $normalizer = new ProductNameNormalizer();

        self::assertSame([], $normalizer->tokens("mleko \xFF\xFE"));
        self::assertSame('', $normalizer->key("\xC3\x28"));
    }

    public function testInputIsCappedAndTokensAreLimited(): void
    {
        $normalizer = new ProductNameNormalizer();

        $tokens = $normalizer->tokens(implode(' ', array_map(static fn(int $i): string => 'slowo' . chr(97 + $i % 26) . chr(97 + intdiv($i, 26)), range(1, 100))));
        self::assertCount(ProductNameNormalizer::MAX_TOKENS, $tokens);

        // A huge single token is cut to the input cap instead of being processed whole.
        $long = $normalizer->tokens(str_repeat('a', 100_000));
        self::assertCount(1, $long);
        self::assertSame(ProductNameNormalizer::MAX_INPUT_CHARS, strlen($long[0]));
    }

    public function testControlAndNulCharactersAreSeparators(): void
    {
        self::assertSame(['mleko', 'ser'], (new ProductNameNormalizer())->tokens("mleko\0ser"));
        self::assertSame(['mleko', 'ser'], (new ProductNameNormalizer())->tokens("mleko\r\nser"));
    }
}
