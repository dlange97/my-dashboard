<?php

declare(strict_types=1);

namespace App\Sanitizer;

/**
 * SEC-03: measures how deeply an HTML string nests its elements, in ONE linear pass, before the
 * string reaches the DOM based sanitizer. The sanitizer's run time grows non-linearly with the
 * depth and a very deep tree crashes the PHP process (SIGSEGV observed at 30 000 nested tags).
 *
 * Keeps a STACK of open element names, like the HTML5 parser does: a closing tag pops the stack
 * only down to the matching open element, and a stray closing tag (no such element is open) is
 * ignored. So `<b></x><b></x>...` cannot hide the depth (W6-02). Only void elements have no
 * children, `<b/>` does NOT close itself. The count is an over-estimate (an element the parser
 * would auto-close still counts), which is the safe direction.
 *
 * W6C-01: the scan follows the HTML5 tokenizer, so text that is NOT markup can neither hide nor
 * invent a tag: comments (`<!-- </b> -->`, `<!-->`, `--!>`), bogus comments, `<?...>`, doctype and
 * quoted / unquoted ATTRIBUTE VALUES (`<b a="</b>">`) are skipped. Regions where the parser's mode
 * is uncertain (CDATA, text elements such as script/style/textarea/iframe, plaintext) are scanned
 * in the safe direction: every `<name` counts as an opening, closing tags are ignored. After a
 * script containing `<!--` (double escaped state) closing tags are ignored for the rest of the
 * string. NoteService measures the sanitized output again as a second fence.
 *
 * W9R-01: the guard follows the SPECIFICATION, but a parser need not. Masterminds (used by symfony/html-sanitizer 7 on
 * PHP < 8.4; version 8 has only the native Dom\HTMLDocument) ends a tag at a `<` and starts a new element (`<b <b <b ...`
 * is as deep as it is long, and ~20 000 of them crash the process). So the FIRST fence is parser independent: the number
 * of raw `<` followed by a letter bounds the number of elements any tolerant parser can build (see rawTagStarts()), and
 * it is checked before anything else.
 * Keep it with the native parser too: it stays as a belt.
 *
 * The number of opening tags is the third fence, and the scan stops as soon as either limit is
 * crossed, so a hostile string cannot make the guard itself expensive (the stack stays small).
 */
final class HtmlNestingGuard
{
    private const VOID_ELEMENTS = [
        'area' => true, 'base' => true, 'br' => true, 'col' => true, 'embed' => true, 'hr' => true,
        'img' => true, 'input' => true, 'link' => true, 'meta' => true, 'source' => true, 'track' => true,
        'wbr' => true,
    ];

    /** Elements whose content is read as text by the HTML5 parser (and treated so by some parsers). */
    private const TEXT_ELEMENTS = [
        'script' => true, 'style' => true, 'textarea' => true, 'title' => true, 'xmp' => true,
        'iframe' => true, 'noembed' => true, 'noframes' => true,
    ];

    private const SPACE = " \t\n\r\f";

    /** Tag names are cut here when the region is scanned in the uncertain mode. */
    private const NAME_SCAN_LIMIT = 32;

    /** Number of `<` immediately followed by an ASCII letter: an upper bound of the elements any HTML parser builds. */
    public static function rawTagStarts(string $html): int
    {
        return (int) preg_match_all('/<[A-Za-z]/', $html);
    }

    public static function maxDepth(string $html): int
    {
        return self::measure($html)[0];
    }

    /**
     * Maximum depth and number of opening tags (non-void elements: a bound on the DOM the sanitizer
     * builds). Stops early once either exceeds its limit; the returned value is then above the limit.
     *
     * @return array{int, int} maximum depth, number of opening tags
     */
    public static function measure(string $html, int $depthLimit = PHP_INT_MAX, int $tagLimit = PHP_INT_MAX): array
    {
        // W9R-01: parser independent fence, before the tokenizer (which follows the spec, not the parser in use).
        $raw = self::rawTagStarts($html);
        if ($raw > $tagLimit) {
            return [$depthLimit === PHP_INT_MAX ? $raw : $depthLimit + 1, $raw];
        }

        /** @var list<string> $stack */
        $stack = [];
        $max = 0;
        $opened = 0;
        $noPop = false;
        $length = strlen($html);
        $pos = 0;

        $open = static function (string $name) use (&$stack, &$max, &$opened): void {
            $stack[] = $name;
            ++$opened;
            $max = max($max, count($stack));
        };

        while (($pos = strpos($html, '<', $pos)) !== false) {
            $next = $html[$pos + 1] ?? '';

            if ($next === '/') {
                $after = $html[$pos + 2] ?? '';
                if ($after === '>') {
                    $pos += 3; // `</>` is dropped

                    continue;
                }
                if ($after === '' || !ctype_alpha($after)) {
                    $pos = self::bogusCommentEnd($html, $pos + 2, $length);

                    continue;
                }
                $nameEnd = self::nameEnd($html, $pos + 2, $length);
                $name = strtolower(substr($html, $pos + 2, $nameEnd - $pos - 2));
                $pos = self::tagEnd($html, $nameEnd, $length);

                if ($noPop || isset(self::VOID_ELEMENTS[$name])) {
                    continue;
                }
                // Pop down to the nearest matching open element; a stray closing tag changes nothing.
                for ($i = count($stack) - 1; $i >= 0; --$i) {
                    if ($stack[$i] === $name) {
                        array_splice($stack, $i);
                        break;
                    }
                }

                continue;
            }

            if ($next === '!') {
                if (substr($html, $pos, 4) === '<!--') {
                    $pos = self::commentEnd($html, $pos + 4, $length);
                } elseif (substr($html, $pos, 9) === '<![CDATA[') {
                    $end = strpos($html, ']]>', $pos + 9);
                    $regionEnd = $end === false ? $length : $end + 3;
                    self::countOpenings($html, $pos + 9, $regionEnd, $open);
                    $pos = $regionEnd;
                } else {
                    $pos = self::bogusCommentEnd($html, $pos + 2, $length);
                }
            } elseif ($next === '?') {
                $pos = self::bogusCommentEnd($html, $pos + 2, $length);
            } elseif ($next === '' || !ctype_alpha($next)) {
                ++$pos; // a stray `<`
            } else {
                $nameEnd = self::nameEnd($html, $pos + 1, $length);
                $name = strtolower(substr($html, $pos + 1, $nameEnd - $pos - 1));
                $pos = self::tagEnd($html, $nameEnd, $length);

                if (!isset(self::VOID_ELEMENTS[$name])) {
                    $open($name);
                    if ($name === 'plaintext') {
                        self::countOpenings($html, $pos, $length, $open);
                        $pos = $length;
                    } elseif (isset(self::TEXT_ELEMENTS[$name])) {
                        $end = self::textEnd($html, $pos, $name, $length);
                        $before = count($stack);
                        self::countOpenings($html, $pos, $end, $open);
                        if ($name === 'script' && strpos(substr($html, $pos, $end - $pos), '<!--') !== false) {
                            $noPop = true;
                        }
                        array_splice($stack, $before);
                        $pos = $end;
                    }
                    if ($max > $depthLimit || $opened > $tagLimit) {
                        return [$max, $opened];
                    }
                }
            }
        }

        return [$max, $opened];
    }

    /** Counts every `<name` in a region where the real tokenization is uncertain (over-estimate). */
    private static function countOpenings(string $html, int $from, int $to, callable $open): void
    {
        $pos = $from;
        while ($pos < $to && ($pos = strpos($html, '<', $pos)) !== false && $pos < $to) {
            $next = $html[$pos + 1] ?? '';
            if ($next !== '' && ctype_alpha($next)) {
                // The name is cut at 32 characters: an unbounded scan from every `<a<a<a...` is quadratic (W9R-02).
                $nameEnd = self::nameEnd($html, $pos + 1, min($to, $pos + 1 + self::NAME_SCAN_LIMIT));
                $name = strtolower(substr($html, $pos + 1, $nameEnd - $pos - 1));
                if (!isset(self::VOID_ELEMENTS[$name])) {
                    $open($name);
                }
            }
            ++$pos;
        }
    }

    /** Start of the closing tag of a text element (`</name` + whitespace, `/` or `>`), or the end of input. */
    private static function textEnd(string $html, int $from, string $name, int $length): int
    {
        $needle = '</' . $name;
        $nlen = strlen($needle);
        $pos = $from;
        while (($pos = stripos($html, $needle, $pos)) !== false) {
            $c = $html[$pos + $nlen] ?? '';
            if ($c === '' || $c === '>' || $c === '/' || ctype_space($c)) {
                return $pos;
            }
            ++$pos;
        }

        return $length;
    }

    /** Position after the end of a comment whose body starts at `$from` (just after `<!--`), per the HTML5 tokenizer. */
    private static function commentEnd(string $html, int $from, int $length): int
    {
        // `<!-->` and `<!--->` are empty comments.
        if (($html[$from] ?? '') === '>') {
            return $from + 1;
        }
        if (substr($html, $from, 2) === '->') {
            return $from + 2;
        }
        $pos = $from;
        while (($pos = strpos($html, '--', $pos)) !== false) {
            if (($html[$pos + 2] ?? '') === '>') {
                return $pos + 3;
            }
            if (substr($html, $pos + 2, 2) === '!>') {
                return $pos + 4;
            }
            ++$pos;
        }

        return $length;
    }

    /** Position after the first `>` (bogus comment, `<?...>`, doctype), or the end of input. */
    private static function bogusCommentEnd(string $html, int $from, int $length): int
    {
        $end = strpos($html, '>', $from);

        return $end === false ? $length : $end + 1;
    }

    /** End of a tag name: the HTML5 tag name state ends at whitespace, `/` or `>`. */
    private static function nameEnd(string $html, int $start, int $length): int
    {
        // The length argument bounds the scan to $length (never past the region), keeping every call linear in what it consumes.
        return $start + strcspn($html, self::SPACE . '/>', $start, max(0, $length - $start));
    }

    /**
     * Position after the `>` that really ends a start or end tag whose attributes begin at `$pos`.
     * Quoted and unquoted attribute values are consumed, so a `>` or `</b>` inside them is not markup.
     */
    private static function tagEnd(string $html, int $pos, int $length): int
    {
        while ($pos < $length) {
            $pos += strspn($html, self::SPACE . '/', $pos);
            if ($pos >= $length) {
                return $length;
            }
            if ($html[$pos] === '>') {
                return $pos + 1;
            }
            // Attribute name (a leading `=` belongs to the name).
            ++$pos;
            $pos += strcspn($html, self::SPACE . '/>=', $pos);
            $pos += strspn($html, self::SPACE, $pos);
            if (($html[$pos] ?? '') !== '=') {
                continue;
            }
            ++$pos;
            $pos += strspn($html, self::SPACE, $pos);
            $quote = $html[$pos] ?? '';
            if ($quote === '"' || $quote === "'") {
                $close = strpos($html, $quote, $pos + 1);
                if ($close === false) {
                    return $length;
                }
                $pos = $close + 1;
            } else {
                $pos += strcspn($html, self::SPACE . '>', $pos);
            }
        }

        return $length;
    }
}
