<?php

declare(strict_types=1);

namespace App\Shopping;

/**
 * Dictionary classifier of product names (PL + EN). Pure and deterministic: no database, no network.
 *
 * Algorithm: tokens from {@see ProductNameNormalizer}; adjacent token pairs are looked up as phrases
 * first (weight 3); remaining tokens are looked up as whole words (raw form, then stem) and as longest
 * prefix of at least 5 characters ("jogurtowy" -> "jogurt"). Weights add up per category; the heaviest
 * category wins, ties go to the category whose word comes first in the name. The match is `confident`
 * when exactly one category matched and at least one hit was a whole word or phrase.
 *
 * SR-15: hash lookups only (no regex over the dictionary), at most 12 tokens x 255 prefix steps, and a
 * time budget: past it the classifier gives up and returns null instead of keeping a worker busy.
 *
 * W6-06: the budget starts AFTER the dictionary index exists, so a cold start never eats it. The index is
 * generated at cache warmup into a PHP file (opcache-friendly, keyed by a version of the dictionary and
 * of this code) and loaded per process; without the file it is built in memory (and written best effort).
 */
final class ShoppingCategoryClassifier
{
    private const PHRASE_WEIGHT = 3;
    private const STRONG_WEIGHT = 3;
    private const WORD_WEIGHT = 1;
    private const MIN_PREFIX = 5;
    private const BUDGET_NANOSECONDS = 50_000_000;

    /** @var array{words: array<string, array{string, int}>, phrases: array<string, array{string, int}>}|null */
    private static ?array $index = null;

    /** @var \Closure(): int */
    private readonly \Closure $clock;

    /**
     * @param string|null $indexFile generated index (kernel cache dir); null keeps the index in memory only
     * @param (\Closure(): int)|null $clock nanosecond clock, injectable for tests
     */
    public function __construct(
        private readonly ProductNameNormalizer $normalizer = new ProductNameNormalizer(),
        private readonly ?string $indexFile = null,
        ?\Closure $clock = null,
    ) {
        $this->clock = $clock ?? static fn (): int => hrtime(true);
    }

    /** Builds the index and writes it to the index file (cache:warmup). */
    public function warmUp(): void
    {
        self::$index = null;
        $this->index();
    }

    public function classify(string $name): ?DictionaryMatch
    {
        // The index FIRST, the budget second: building it must not count against the budget (W6-06).
        $index = $this->index();
        $deadline = ($this->clock)() + self::BUDGET_NANOSECONDS;

        $tokens = $this->normalizer->tokens($name);
        $stems = array_map($this->normalizer->stem(...), $tokens);

        /** @var array<string, array{score: int, first: int, exact: bool}> $scores */
        $scores = [];
        $count = count($tokens);
        for ($i = 0; $i < $count; ++$i) {
            if (($this->clock)() > $deadline) {
                return null;
            }

            if ($i + 1 < $count) {
                $phrase = $stems[$i] . ' ' . $stems[$i + 1];
                if (isset($index['phrases'][$phrase])) {
                    $this->add($scores, $index['phrases'][$phrase][0], self::PHRASE_WEIGHT, $i, true);
                    ++$i; // both words of the phrase are consumed
                    continue;
                }
            }

            $hit = $this->lookup($tokens[$i], $stems[$i], $index['words'], $deadline);
            if ($hit !== null) {
                $this->add($scores, $hit[0], $hit[1], $i, $hit[2]);
            }
        }

        if ($scores === []) {
            return null;
        }

        $winner = null;
        foreach ($scores as $category => $score) {
            if (
                $winner === null
                || $score['score'] > $scores[$winner]['score']
                || ($score['score'] === $scores[$winner]['score'] && $score['first'] < $scores[$winner]['first'])
            ) {
                $winner = $category;
            }
        }

        $category = ShoppingCategory::tryFrom((string) $winner);
        if ($category === null) {
            return null;
        }

        return new DictionaryMatch($category, count($scores) === 1 && $scores[$winner]['exact']);
    }

    /**
     * @param array<string, array{score: int, first: int, exact: bool}> $scores
     */
    private function add(array &$scores, string $category, int $weight, int $position, bool $exact): void
    {
        if (!isset($scores[$category])) {
            $scores[$category] = ['score' => 0, 'first' => $position, 'exact' => false];
        }
        $scores[$category]['score'] += $weight;
        $scores[$category]['exact'] = $scores[$category]['exact'] || $exact;
    }

    /**
     * @param array<string, array{string, int}> $words
     * @return array{string, int, bool}|null category, weight, whole-word match
     */
    private function lookup(string $token, string $stem, array $words, int $deadline): ?array
    {
        foreach ([$token, $stem] as $candidate) {
            if (isset($words[$candidate])) {
                return [$words[$candidate][0], $words[$candidate][1], true];
            }
        }

        // Longest prefix first, so "cukierki" (candy) beats the prefix "cukier" (sugar).
        foreach ([$token, $stem] as $candidate) {
            for ($length = mb_strlen($candidate, 'UTF-8') - 1; $length >= self::MIN_PREFIX; --$length) {
                if (($this->clock)() > $deadline) {
                    return null;
                }
                $prefix = mb_substr($candidate, 0, $length, 'UTF-8');
                if (isset($words[$prefix])) {
                    return [$words[$prefix][0], $words[$prefix][1], false];
                }
            }
        }

        return null;
    }

    /** @return array{words: array<string, array{string, int}>, phrases: array<string, array{string, int}>} */
    private function index(): array
    {
        if (self::$index !== null) {
            return self::$index;
        }

        $version = $this->version();
        if ($this->indexFile !== null && is_file($this->indexFile)) {
            $stored = @include $this->indexFile;
            if (is_array($stored) && ($stored['version'] ?? null) === $version && is_array($stored['index'] ?? null)) {
                /** @var array{words: array<string, array{string, int}>, phrases: array<string, array{string, int}>} $loaded */
                $loaded = $stored['index'];

                return self::$index = $loaded;
            }
        }

        $words = [];
        $phrases = [];
        $entries = ShoppingCategoryDictionary::entries();

        // Strong modifiers first, so they keep their weight when a category also lists them as plain words.
        foreach (['strong' => self::STRONG_WEIGHT, 'words' => self::WORD_WEIGHT] as $group => $weight) {
            foreach (ShoppingCategory::cases() as $category) {
                foreach ($entries[$category->value][$group] ?? [] as $entry) {
                    $tokens = $this->normalizer->tokens($entry);
                    if ($tokens === []) {
                        continue;
                    }
                    $stems = array_map($this->normalizer->stem(...), $tokens);

                    if (count($tokens) === 1) {
                        foreach (array_unique([$tokens[0], $stems[0]]) as $key) {
                            $words[$key] ??= [$category->value, $weight];
                        }
                    } elseif (count($tokens) === 2) {
                        $phrases[$stems[0] . ' ' . $stems[1]] ??= [$category->value, self::PHRASE_WEIGHT];
                    }
                    // Longer phrases are not indexed: only pairs are matched.
                }
            }
        }

        self::$index = ['words' => $words, 'phrases' => $phrases];
        $this->store($version, self::$index);

        return self::$index;
    }

    /** Changes whenever the dictionary or the code that builds the index changes. */
    private function version(): string
    {
        // Cheap on purpose (this runs once per PHP process): file stamps, not a hash of the dictionary.
        $stamp = '';
        foreach ([__FILE__, __DIR__ . '/ProductNameNormalizer.php', __DIR__ . '/ShoppingCategoryDictionary.php'] as $file) {
            $stamp .= (int) @filemtime($file) . ':' . (int) @filesize($file) . '|';
        }

        return md5($stamp);
    }

    /**
     * Best effort and atomic (temp file + rename): a read-only or missing directory only means "build per process".
     *
     * @param array{words: array<string, array{string, int}>, phrases: array<string, array{string, int}>} $index
     */
    private function store(string $version, array $index): void
    {
        if ($this->indexFile === null || !is_dir(dirname($this->indexFile)) || !is_writable(dirname($this->indexFile))) {
            return;
        }

        $temp = $this->indexFile . '.' . bin2hex(random_bytes(6)) . '.tmp';
        $php = "<?php\n\nreturn " . var_export(['version' => $version, 'index' => $index], true) . ";\n";
        if (@file_put_contents($temp, $php) === false || !@rename($temp, $this->indexFile)) {
            @unlink($temp);
        }
    }

    /** @return array<string, int> number of indexed words and phrases per category (diagnostics and tests) */
    public function sizes(): array
    {
        $index = $this->index();
        $sizes = [];
        foreach ([$index['words'], $index['phrases']] as $map) {
            foreach ($map as [$category]) {
                $sizes[$category] = ($sizes[$category] ?? 0) + 1;
            }
        }

        return $sizes;
    }
}
