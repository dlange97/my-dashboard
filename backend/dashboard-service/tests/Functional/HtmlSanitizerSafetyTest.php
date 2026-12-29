<?php

declare(strict_types=1);

namespace App\Tests\Functional;

use App\Sanitizer\HtmlNestingGuard;
use App\Service\NoteService;
use App\Tests\Support\HtmlVectors;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;
use Symfony\Component\HtmlSanitizer\Parser\MastermindsParser;
use Symfony\Component\HtmlSanitizer\Parser\NativeParser;
use Symfony\Component\HtmlSanitizer\Parser\ParserInterface;

/**
 * W9R-01 / W9R-02: no input of at most 60 000 bytes may crash the sanitizer or cost the guard more than a few ms.
 * Each vector runs in its own PHP process through the real NoteService, so a SIGSEGV (exit code 139) is detected.
 */
final class HtmlSanitizerSafetyTest extends TestCase
{
    /** Measured over thousands of random inputs: the parser (adoption agency, implied elements) never exceeded the guard by more than 7, whatever the length. */
    private const PARSER_MARGIN = 8;

    /** @return iterable<string, array{int}> */
    public static function hostileVectors(): iterable
    {
        foreach (array_keys(HtmlVectors::hostile()) as $i => $name) {
            yield $name => [$i];
        }
    }

    /** @return iterable<string, array{int}> */
    public static function legitimateVectors(): iterable
    {
        foreach (array_keys(HtmlVectors::legitimate()) as $i => $name) {
            yield $name => [$i];
        }
    }

    /** @return array{int, string} exit code, stdout */
    private function runVector(string $kind, int $index): array
    {
        $process = proc_open(
            [PHP_BINARY, dirname(__DIR__) . '/Support/sanitize_vector.php', $kind, (string) $index],
            [1 => ['pipe', 'w'], 2 => ['pipe', 'w']],
            $pipes,
            dirname(__DIR__, 2),
            ['APP_ENV' => 'test'] + getenv(),
        );
        self::assertIsResource($process);
        $out = (string) stream_get_contents($pipes[1]);
        stream_get_contents($pipes[2]);

        return [proc_close($process), trim($out)];
    }

    #[DataProvider('hostileVectors')]
    public function testHostileInputIsRejectedWithoutCrashing(int $index): void
    {
        [$code, $out] = $this->runVector('hostile', $index);

        self::assertSame(0, $code, 'the sanitizer process died (139 = SIGSEGV)');
        self::assertSame('rejected', $out);
    }

    #[DataProvider('legitimateVectors')]
    public function testLegitimateInputIsStillAccepted(int $index): void
    {
        [$code, $out] = $this->runVector('legitimate', $index);

        self::assertSame(0, $code);
        self::assertSame('accepted', $out);
    }

    public function testHostileVectorsFitTheBodyLimitAndAreRejectedByTheRawCountFence(): void
    {
        foreach (HtmlVectors::hostile() as $name => $html) {
            self::assertLessThanOrEqual(NoteService::MAX_CONTENT_BYTES, strlen($html), $name);
        }
        self::assertGreaterThan(NoteService::MAX_TAG_COUNT, HtmlNestingGuard::rawTagStarts(str_repeat('<b ', 19990)));
        self::assertSame(0, HtmlNestingGuard::rawTagStarts('a < b and <3 and 5 > 3 and <!-- x --> <?php'));
    }

    /** W9R-02: the guard is linear, whatever the input. */
    public function testGuardIsFastOnTheWorstInputs(): void
    {
        $worst = [
            '<script>' . str_repeat('<a', 29990),
            '<![CDATA[' . str_repeat('<a', 29990),
            '<plaintext>' . str_repeat('<b ', 19990),
            '<script>' . str_repeat('<a', 4900),
            str_repeat('<', 60000),
            str_repeat('<!--', 15000),
            str_repeat('<b a="', 10000),
            str_repeat('<title>', 8000),
            str_repeat('<b>', 19990),
        ];
        foreach ($worst as $i => $html) {
            self::assertLessThanOrEqual(NoteService::MAX_CONTENT_BYTES, strlen($html));
            $started = microtime(true);
            HtmlNestingGuard::measure($html, NoteService::MAX_NESTING_DEPTH, NoteService::MAX_TAG_COUNT);
            // The unfixed guard needed 3.9 s for the first input; a loaded CI runner gets a generous margin.
            self::assertLessThan(0.15, microtime(true) - $started, 'input #' . $i);
        }
    }

    /** @return iterable<string, array{ParserInterface}> */
    public static function parsers(): iterable
    {
        yield 'native (used since PHP 8.4)' => [new NativeParser()];
        yield 'masterminds (used before PHP 8.4)' => [new MastermindsParser()];
    }

    /**
     * Differential test against the parsers of symfony/html-sanitizer:
     *  1. well formed input (no `<` inside tags), Masterminds: the guard never reports a depth lower than the DOM by more
     *     than the margin (the parser may insert implied elements). Not true for the native parser: it ignores the closing
     *     tag in `<b><div></b>`, so the DOM keeps growing (bounded by 2; the output fence of NoteService answers 422);
     *  2. ANY input, however broken: the DOM is never deeper than the number of raw `<letter` plus a small constant,
     *     so the raw count fence of the guard bounds what the parser can build.
     */
    #[DataProvider('parsers')]
    public function testGuardAgainstTheRealParser(ParserInterface $parser): void
    {
        mt_srand(20261222);
        $names = ['b', 'i', 'u', 'span', 'div', 'p', 'ul', 'li', 'a', 'em', 'strong', 'blockquote'];
        $checked = 0;

        for ($n = 0; $n < 400; ++$n) {
            $html = '';
            $length = mt_rand(1, 40);
            for ($k = 0; $k < $length; ++$k) {
                $name = $names[mt_rand(0, count($names) - 1)];
                $html .= match (mt_rand(0, 9)) {
                    0, 1, 2, 3 => "<$name>",
                    4, 5 => "</$name>",
                    6 => "<$name a=\"x>y</b>\">",
                    7 => '<!-- </' . $name . '> -->',
                    8 => 'text ',
                    default => "<$name/>",
                };
            }
            $guard = HtmlNestingGuard::maxDepth($html);
            $dom = self::domDepth($parser, $html);
            if ($parser instanceof MastermindsParser) {
                self::assertGreaterThanOrEqual($dom - self::PARSER_MARGIN, $guard, 'guard below the parser for: ' . $html);
            }
            self::assertLessThanOrEqual(HtmlNestingGuard::rawTagStarts($html) + 3, $dom, 'DOM deeper than the raw count for: ' . $html);
            ++$checked;
        }

        $junk = ['<b ', '<b<', '<a href=', '<i a="', "'", '"', '>', '<', ' ', '<!', '<?', '</', '<x', "\n", '=', '<div ', '/'];
        for ($n = 0; $n < 400; ++$n) {
            $html = '';
            for ($k = mt_rand(1, 60); $k > 0; --$k) {
                $html .= $junk[mt_rand(0, count($junk) - 1)];
            }
            $dom = self::domDepth($parser, $html);
            self::assertLessThanOrEqual(HtmlNestingGuard::rawTagStarts($html) + 3, $dom, 'DOM deeper than the raw count for: ' . $html);
            ++$checked;
        }
        self::assertSame(800, $checked);
    }

    /**
     * The HTML5 algorithm reopens unclosed formatting elements in every following block, so this input would build O(n^2)
     * nodes (17 KB = 500 000 nodes, 423 MB) at a depth the guard accepts. NativeParser prevents it; an update must not lose that.
     */
    public function testUnclosedFormattingElementsAreNotMultiplied(): void
    {
        $html = '';
        for ($n = 0; $n < 1000; ++$n) {
            $html .= '<p><b id=' . $n . '></p>';
        }
        $root = (new NativeParser())->parse($html);

        self::assertNotNull($root);
        self::assertLessThanOrEqual(2 * 1000 + 10, self::countElements($root));
    }

    private static function countElements(\DOMNode|\Dom\Node $node): int
    {
        $count = 0;
        foreach ($node->childNodes as $child) {
            $count += $child->nodeType === XML_ELEMENT_NODE ? 1 + self::countElements($child) : 0;
        }

        return $count;
    }

    private static function domDepth(ParserInterface $parser, string $html): int
    {
        $root = $parser->parse($html);
        $depth = static function (\DOMNode|\Dom\Node $node) use (&$depth): int {
            $max = 0;
            foreach ($node->childNodes as $child) {
                if ($child->nodeType === XML_ELEMENT_NODE) {
                    $max = max($max, 1 + $depth($child));
                }
            }

            return $max;
        };

        return $root === null ? 0 : $depth($root);
    }
}
