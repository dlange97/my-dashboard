<?php

declare(strict_types=1);

namespace App\Shopping;

/**
 * Turns a product name into comparable tokens: lower case, no diacritics (also "ł"), punctuation as
 * separators, quantities and units removed, simple plural stemming.
 *
 * Safety (SR-15): only mb_* / intl Normalizer and linear regexes (`u` flag, no nested quantifiers, result
 * checked), the input is cut to 255 characters and the result to 12 tokens, invalid UTF-8 yields no tokens.
 * Pure function of its input: no I/O, no logging.
 */
final class ProductNameNormalizer
{
    public const MAX_INPUT_CHARS = 255;
    public const MAX_TOKENS = 12;

    /** Units written next to (or instead of) a quantity: "500g", "2 szt", "1,5 l". */
    private const UNITS = [
        'g', 'kg', 'dkg', 'dag', 'mg', 'l', 'ml', 'dl', 'cl', 'szt', 'sztuk', 'sztuki', 'sztuka', 'op', 'opak',
        'opakowanie', 'opakowania', 'pcs', 'pc', 'pack', 'packs', 'lb', 'lbs', 'oz', 'litr', 'litry', 'litrow',
        'gram', 'gramy', 'gramow', 'kilo', 'kilogram', 'tab', 'tabl',
    ];

    /** Function words ignored in keys and phrases ("pasta do zebow" = "pasta zebow"). */
    private const STOP_WORDS = [
        'do', 'z', 'ze', 'na', 'w', 'i', 'oraz', 'dla', 'bez', 'od', 'of', 'and', 'with', 'the', 'a', 'an', 'for', 'in', 'from', 'no',
    ];

    /** Words that end in "s"/vowels but are not plurals, so stemming leaves them alone. */
    private const STEM_EXCEPTIONS = ['ananas', 'hummus', 'couscous', 'asparagus', 'citrus', 'cukier', 'bagel'];

    /** @var array<string, true> */
    private static array $units = [];
    /** @var array<string, true> */
    private static array $stopWords = [];
    /** @var array<string, true> */
    private static array $stemExceptions = [];

    /** Stemmed tokens joined with a space: equal keys = "the same product". Empty when nothing meaningful is left. */
    public function key(string $name): string
    {
        return implode(' ', $this->stemmedTokens($name));
    }

    /** @return list<string> */
    public function stemmedTokens(string $name): array
    {
        return array_map($this->stem(...), $this->tokens($name));
    }

    /**
     * Normalized tokens without quantities, units and function words (not stemmed).
     *
     * @return list<string>
     */
    public function tokens(string $name): array
    {
        self::init();

        $clean = $this->clean($name);
        if ($clean === '') {
            return [];
        }

        $tokens = [];
        foreach (explode(' ', $clean) as $token) {
            if ($token === '' || isset(self::$stopWords[$token])) {
                continue;
            }
            $token = $this->stripQuantity($token);
            if ($token === '') {
                continue;
            }
            $tokens[] = $token;
            if (count($tokens) >= self::MAX_TOKENS) {
                break;
            }
        }

        return $tokens;
    }

    /**
     * One-step plural stemmer for Polish and English: "mleka"->"mlek", "jablka"->"jablk", "apples"->"appl",
     * "tomatoes"->"tomat", "jogurtami"->"jogurt". It only has to be consistent (singular and plural give the
     * same stem), the stem is never shown to the user.
     */
    public function stem(string $token): string
    {
        self::init();

        $length = mb_strlen($token, 'UTF-8');
        if ($length < 4 || isset(self::$stemExceptions[$token])) {
            return $token;
        }

        if (str_ends_with($token, 'ies') && $length > 4) {
            $token = substr($token, 0, -3) . 'i';
        } elseif (($length > 5) && (str_ends_with($token, 'ami') || str_ends_with($token, 'ach'))) {
            $token = substr($token, 0, -3);
        } elseif (($length > 6) && str_ends_with($token, 'ow')) {
            $token = substr($token, 0, -2);
        } elseif (preg_match('/(?:oes|xes|ches|shes|sses)$/', $token) === 1) {
            $token = substr($token, 0, -2);
        } elseif (str_ends_with($token, 's') && !str_ends_with($token, 'ss') && !str_ends_with($token, 'us') && !str_ends_with($token, 'is')) {
            $token = substr($token, 0, -1);
        }

        if (mb_strlen($token, 'UTF-8') >= 4 && in_array(substr($token, -1), ['y', 'i', 'e', 'a', 'u', 'o'], true)) {
            $token = substr($token, 0, -1);
        }

        return $token;
    }

    /** Lower case, NFKC, no diacritics/format characters, non-alphanumerics as single spaces. Empty on bad input. */
    private function clean(string $name): string
    {
        if ($name === '' || !mb_check_encoding($name, 'UTF-8')) {
            return '';
        }

        $text = mb_substr($name, 0, self::MAX_INPUT_CHARS, 'UTF-8');
        $text = \Normalizer::normalize($text, \Normalizer::FORM_KC);
        if ($text === false) {
            return '';
        }

        $text = \Normalizer::normalize(mb_strtolower($text, 'UTF-8'), \Normalizer::FORM_D);
        if ($text === false) {
            return '';
        }

        // Combining marks (diacritics) and invisible format characters (zero-width, bidi overrides).
        $text = preg_replace('/[\p{Mn}\p{Cf}]+/u', '', $text);
        if ($text === null) {
            return '';
        }
        $text = strtr($text, ['ł' => 'l', 'ø' => 'o', 'ß' => 'ss', 'æ' => 'ae', 'œ' => 'oe', 'đ' => 'd', 'ı' => 'i']);

        $text = preg_replace('/[^\p{L}\p{N}]+/u', ' ', $text);
        if ($text === null) {
            return '';
        }

        return trim($text);
    }

    /** "500g" -> '', "2x500g" -> '', "7up" -> "7up", "kg" -> '' (units on their own are noise). */
    private function stripQuantity(string $token): string
    {
        if (isset(self::$units[$token])) {
            return '';
        }

        // At most a few rounds: "2x500g" = 2, x, 500, g.
        for ($round = 0; $round < 4 && $token !== '' && ctype_digit($token[0]); ++$round) {
            $rest = ltrim($token, '0123456789');
            if ($rest === '' || isset(self::$units[$rest])) {
                return '';
            }
            if ($rest[0] !== 'x') {
                return $token;
            }
            $token = substr($rest, 1);
            if ($token === '' || isset(self::$units[$token])) {
                return '';
            }
        }

        return $token;
    }

    private static function init(): void
    {
        if (self::$units === []) {
            self::$units = array_fill_keys(self::UNITS, true);
            self::$stopWords = array_fill_keys(self::STOP_WORDS, true);
            self::$stemExceptions = array_fill_keys(self::STEM_EXCEPTIONS, true);
        }
    }
}
