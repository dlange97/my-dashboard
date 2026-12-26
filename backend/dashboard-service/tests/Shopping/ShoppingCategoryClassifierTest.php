<?php

declare(strict_types=1);

namespace App\Tests\Shopping;

use App\Shopping\ShoppingCategory;
use App\Shopping\ShoppingCategoryClassifier;
use App\Shopping\ShoppingCategoryDictionary;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

final class ShoppingCategoryClassifierTest extends TestCase
{
    /** @return iterable<string, array{string, string}> */
    public static function expectations(): iterable
    {
        // Polish
        yield 'pl mleko' => ['mleko', 'dairy'];
        yield 'pl Mleko 2% 1l' => ['Mleko 2% 1l', 'dairy'];
        yield 'pl ser żółty' => ['ser żółty', 'dairy'];
        yield 'pl jajka' => ['jajka 10 szt', 'dairy'];
        yield 'pl masło' => ['masło', 'dairy'];
        yield 'pl kurczak' => ['filet z kurczaka', 'meat'];
        yield 'pl kiełbasa' => ['kiełbasa', 'meat'];
        yield 'pl łosoś' => ['łosoś', 'meat'];
        yield 'pl jabłka' => ['jabłka', 'fruits'];
        yield 'pl jablka no diacritics' => ['jablka', 'fruits'];
        yield 'pl banany' => ['banany 1kg', 'fruits'];
        yield 'pl pomidory' => ['pomidory', 'vegetables'];
        yield 'pl ziemniaki' => ['ziemniaki', 'vegetables'];
        yield 'pl ogórek' => ['ogórek', 'vegetables'];
        yield 'pl chleb' => ['chleb razowy', 'bakery'];
        yield 'pl bułki' => ['bułki', 'bakery'];
        yield 'pl mąka' => ['mąka pszenna', 'bakery'];
        yield 'pl woda' => ['woda gazowana', 'beverages'];
        yield 'pl piwo' => ['piwo', 'beverages'];
        yield 'pl kawa' => ['kawa', 'beverages'];
        yield 'pl herbata' => ['herbata zielona', 'beverages'];
        yield 'pl chipsy' => ['chipsy paprykowe', 'snacks'];
        yield 'pl czekolada' => ['czekolada', 'snacks'];
        yield 'pl ciastka' => ['ciastka', 'snacks'];
        yield 'pl lody' => ['lody', 'frozen'];
        yield 'pl mrożonki' => ['mrożonki', 'frozen'];
        yield 'pl frytki' => ['frytki', 'frozen'];
        yield 'pl sól' => ['sól', 'spices'];
        yield 'pl pieprz' => ['pieprz czarny', 'spices'];
        yield 'pl cynamon' => ['cynamon', 'spices'];
        yield 'pl olej' => ['olej rzepakowy', 'spices'];
        yield 'pl papier toaletowy' => ['papier toaletowy', 'household'];
        yield 'pl płyn do naczyń' => ['płyn do naczyń', 'household'];
        yield 'pl proszek do prania' => ['proszek do prania', 'household'];
        yield 'pl szampon' => ['szampon', 'hygiene'];
        yield 'pl pasta do zębów' => ['pasta do zębów', 'hygiene'];
        yield 'pl mydło' => ['mydło', 'hygiene'];
        // English
        yield 'en milk' => ['milk', 'dairy'];
        yield 'en cheese' => ['Cheddar Cheese', 'dairy'];
        yield 'en eggs' => ['eggs', 'dairy'];
        yield 'en chicken' => ['chicken breast', 'meat'];
        yield 'en salmon' => ['salmon', 'meat'];
        yield 'en apples' => ['apples', 'fruits'];
        yield 'en strawberries' => ['strawberries', 'fruits'];
        yield 'en carrots' => ['carrots', 'vegetables'];
        yield 'en tomatoes' => ['tomatoes', 'vegetables'];
        yield 'en bread' => ['bread', 'bakery'];
        yield 'en baguette' => ['baguette', 'bakery'];
        yield 'en coffee' => ['coffee', 'beverages'];
        yield 'en beer' => ['beer', 'beverages'];
        yield 'en cookies' => ['cookies', 'snacks'];
        yield 'en chocolate' => ['chocolate', 'snacks'];
        yield 'en ice cream' => ['ice cream', 'frozen'];
        yield 'en frozen pizza' => ['frozen pizza', 'frozen'];
        yield 'en salt' => ['salt', 'spices'];
        yield 'en olive oil' => ['olive oil', 'spices'];
        yield 'en toilet paper' => ['toilet paper', 'household'];
        yield 'en dish soap' => ['dish soap', 'household'];
        yield 'en shampoo' => ['shampoo', 'hygiene'];
        yield 'en toothpaste' => ['toothpaste', 'hygiene'];
        // Inflection and prefixes
        yield 'prefix jogurtowy' => ['deser jogurtowy', 'dairy'];
        yield 'plural jogurty' => ['jogurty', 'dairy'];
        yield 'instrumental jogurtami' => ['jogurtami', 'dairy'];
        yield 'upper case with noise' => ['  MLEKO!!!  ', 'dairy'];
        yield 'NFD input' => ["Mleko\u{0301}", 'dairy'];
    }

    #[DataProvider('expectations')]
    public function testClassifies(string $name, string $expected): void
    {
        $match = (new ShoppingCategoryClassifier())->classify($name);

        self::assertNotNull($match, $name);
        self::assertSame($expected, $match->category->value, $name);
    }

    /** @return iterable<string, array{string, string}> */
    public static function collisions(): iterable
    {
        yield 'juice beats the fruit' => ['sok jabłkowy', 'beverages'];
        yield 'apple juice (en)' => ['apple juice', 'beverages'];
        yield 'frozen beats the vegetable' => ['mrożone warzywa', 'frozen'];
        yield 'frozen peas (en)' => ['frozen peas', 'frozen'];
        yield 'candy is not sugar' => ['cukierki', 'snacks'];
        yield 'powdered sugar is baking' => ['cukier puder', 'bakery'];
        yield 'sugar is a spice' => ['cukier', 'spices'];
        yield 'peanut butter is not butter' => ['peanut butter', 'snacks'];
        yield 'hand cream is not cream' => ['hand cream', 'hygiene'];
        yield 'bell pepper is a vegetable' => ['bell pepper', 'vegetables'];
        yield 'pepper is a spice' => ['pepper', 'spices'];
        yield 'sweet paprika is a spice' => ['papryka słodka', 'spices'];
        yield 'paprika vegetable' => ['papryka czerwona', 'vegetables'];
        yield 'oat milk is a drink' => ['oat milk', 'beverages'];
        yield 'coconut milk' => ['mleko kokosowe', 'dairy'];
        yield 'tie goes to the first word' => ['jogurt truskawkowy', 'dairy'];
        yield 'tie goes to the first word, reversed' => ['truskawkowy jogurt', 'fruits'];
    }

    #[DataProvider('collisions')]
    public function testCollisionsAreResolvedDeterministically(string $name, string $expected): void
    {
        $classifier = new ShoppingCategoryClassifier();

        $first = $classifier->classify($name);
        self::assertNotNull($first, $name);
        self::assertSame($expected, $first->category->value, $name);

        // Same answer every time, also from a fresh instance.
        self::assertEquals($first, (new ShoppingCategoryClassifier())->classify($name));
    }

    public function testConfidenceIsHighOnlyForUnambiguousWholeWordMatches(): void
    {
        $classifier = new ShoppingCategoryClassifier();

        self::assertTrue($classifier->classify('mleko')?->confident);
        self::assertTrue($classifier->classify('ser żółty')?->confident);
        self::assertFalse($classifier->classify('jogurt truskawkowy')?->confident, 'two categories matched');
        self::assertFalse($classifier->classify('deser jogurtowy')?->confident, 'prefix match only');
    }

    /** @return iterable<string, array{string}> */
    public static function unknown(): iterable
    {
        yield 'gibberish' => ['xyzzy qwerty'];
        yield 'empty' => [''];
        yield 'spaces' => ['     '];
        yield 'digits' => ['12345'];
        yield 'quantity only' => ['500 g'];
        yield 'dry goods have no category' => ['ryż'];
        yield 'emoji' => ['🍎🍎🍎'];
        yield 'cyrillic' => ['молоко'];
        yield 'short prefix must not match' => ['kawalek'];
    }

    #[DataProvider('unknown')]
    public function testUnknownNamesGiveNull(string $name): void
    {
        self::assertNull((new ShoppingCategoryClassifier())->classify($name));
    }

    public function testDictionaryIsRichForEveryCategoryButOther(): void
    {
        $classifier = new ShoppingCategoryClassifier();
        $classifier->classify('mleko'); // builds the index

        $entries = ShoppingCategoryDictionary::entries();
        self::assertSame(ShoppingCategory::values(), array_keys($entries), 'one entry per category, in enum order');

        foreach (ShoppingCategory::cases() as $category) {
            $words = count($entries[$category->value]['words']) + count($entries[$category->value]['strong']);
            if ($category === ShoppingCategory::Other) {
                self::assertSame(0, $words, 'nothing maps to "other"');
                continue;
            }
            self::assertGreaterThanOrEqual(40, $words, $category->value);
            self::assertGreaterThanOrEqual(30, $classifier->sizes()[$category->value] ?? 0, $category->value . ' indexed entries');
        }
    }

    /** SR-15: adversarial input never throws and stays inside a time budget. */
    public function testAdversarialInputsStayWithinTheTimeBudget(): void
    {
        $classifier = new ShoppingCategoryClassifier();
        $inputs = [
            str_repeat('a', 100) . '!',
            str_repeat('(', 100),
            str_repeat(' ', 100),
            str_repeat("\u{202E}", 100),
            str_repeat("\u{200B}", 100),
            str_repeat("e\u{0301}", 50),
            str_repeat('🍎', 100),
            str_repeat("\0", 100),
            str_repeat('ab ', 33),
            "\xFF\xFE" . str_repeat('x', 98),
            str_repeat('ą', 100),
            str_repeat("\u{FDFA}", 100),
            implode(' ', array_fill(0, 50, 'mleko')),
            str_repeat('mleko', 20),
            str_repeat('1', 100) . 'kg',
        ];

        $started = hrtime(true);
        for ($i = 0; $i < 1000; ++$i) {
            $classifier->classify($inputs[$i % count($inputs)]);
        }
        $elapsedMs = (hrtime(true) - $started) / 1_000_000;

        // 500 ms budget (SR-15); the coverage driver instruments every line, so it gets more room.
        $budgetMs = extension_loaded('pcov') && ini_get('pcov.enabled') ? 4000 : 500;
        self::assertLessThan($budgetMs, $elapsedMs, sprintf('1000 adversarial calls took %.0f ms', $elapsedMs));
    }

    /** W6-06: the time budget must start only after the (cold) index exists. Deterministic: no wall-clock dependency. */
    public function testColdStartBuildsTheIndexBeforeTheBudgetStarts(): void
    {
        self::resetIndex();
        $indexWasReadyAtFirstClockRead = null;
        $clock = static function () use (&$indexWasReadyAtFirstClockRead): int {
            $indexWasReadyAtFirstClockRead ??= (new \ReflectionProperty(ShoppingCategoryClassifier::class, 'index'))->getValue() !== null;

            return 0; // frozen clock: the budget can never run out
        };

        $match = (new ShoppingCategoryClassifier(clock: $clock))->classify('mleko');

        self::assertTrue($indexWasReadyAtFirstClockRead, 'the clock was read before the index was built');
        self::assertSame('dairy', $match?->category->value);
    }

    /** A slow (cold) build must not turn into a null suggestion: only time spent AFTER the build counts. */
    public function testSlowIndexBuildDoesNotConsumeTheBudget(): void
    {
        self::resetIndex();
        $now = 0;
        // The clock jumps by a full second on every read: the budget (50 ms) is only exceeded if the
        // first read happens before the index build, which this test pins via the call order above.
        $built = false;
        $clock = static function () use (&$now, &$built): int {
            $built = $built || (new \ReflectionProperty(ShoppingCategoryClassifier::class, 'index'))->getValue() !== null;

            return $built ? 0 : ($now += 1_000_000_000);
        };

        self::assertSame('dairy', (new ShoppingCategoryClassifier(clock: $clock))->classify('mleko')?->category->value);
    }

    public function testBudgetStillStopsRunawayInputAfterTheIndexExists(): void
    {
        $classifier = new ShoppingCategoryClassifier(clock: static function (): int {
            static $t = 0;

            return $t += 40_000_000; // 40 ms per read: the second read is already past the 50 ms budget
        });

        self::assertNull($classifier->classify(str_repeat('mleko ', 6)));
    }

    public function testGeneratedIndexFileIsReusedAndSelfHeals(): void
    {
        $dir = sys_get_temp_dir() . '/w6c-index-' . bin2hex(random_bytes(4));
        mkdir($dir);
        $file = $dir . '/index.php';

        try {
            self::resetIndex();
            (new ShoppingCategoryClassifier(indexFile: $file))->warmUp();
            self::assertFileExists($file);
            self::assertSame([], glob($file . '.*.tmp'), 'no temp file left behind');

            // A fresh process (static reset) reads the file instead of building: prove it with a marker entry.
            /** @var array{version: string, index: array{words: array<string, array{string, int}>, phrases: array<string, array{string, int}>}} $data */
            $data = require $file;
            $data['index']['words']['w6cmarkerword'] = ['frozen', 3];
            file_put_contents($file, '<?php return ' . var_export($data, true) . ';');
            self::resetIndex();
            self::assertSame('frozen', (new ShoppingCategoryClassifier(indexFile: $file))->classify('w6cmarkerword')?->category->value);

            // A stale version is ignored and rebuilt (marker gone), and so is a corrupt file.
            $data['version'] = 'stale';
            file_put_contents($file, '<?php return ' . var_export($data, true) . ';');
            self::resetIndex();
            self::assertNull((new ShoppingCategoryClassifier(indexFile: $file))->classify('w6cmarkerword'));
            self::resetIndex();
            file_put_contents($file, '<?php return "garbage";');
            self::assertSame('dairy', (new ShoppingCategoryClassifier(indexFile: $file))->classify('mleko')?->category->value);
        } finally {
            foreach (glob($dir . '/*') ?: [] as $f) {
                unlink($f);
            }
            rmdir($dir);
            self::resetIndex();
        }
    }

    private static function resetIndex(): void
    {
        (new \ReflectionProperty(ShoppingCategoryClassifier::class, 'index'))->setValue(null, null);
    }
}
