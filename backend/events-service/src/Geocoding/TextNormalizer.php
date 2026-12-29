<?php

declare(strict_types=1);

namespace App\Geocoding;

/**
 * Text hygiene for geocoding (GEO-25, GEO-P09): user queries and names coming back from the index.
 *
 * NFC, every `\p{C}` code point removed (controls, bidi overrides U+202A-202E / U+2066-2069, zero-width and
 * other format characters, private use, unassigned), white space collapsed to one space, trimmed and cut to a
 * maximum number of characters (on a code point boundary, never inside a UTF-8 sequence).
 */
final class TextNormalizer
{
    /** Invalid UTF-8 yields null: such input is rejected (queries) or dropped (index values). */
    public static function clean(string $value, int $maxLength): ?string
    {
        if ($value === '') {
            return '';
        }
        if (!mb_check_encoding($value, 'UTF-8')) {
            return null;
        }

        $normalized = \Normalizer::normalize($value, \Normalizer::FORM_C);
        if (!is_string($normalized)) {
            return null;
        }

        // Tabs and line breaks become spaces first so words do not get glued together, then all of \p{C} goes.
        $normalized = (string) preg_replace('/[\t\n\r\x{0085}\x{2028}\x{2029}]+/u', ' ', $normalized);
        $normalized = (string) preg_replace('/\p{C}+/u', '', $normalized);
        $normalized = trim((string) preg_replace('/[\s\x{00A0}\x{2000}-\x{200A}\x{202F}\x{205F}\x{3000}]+/u', ' ', $normalized));

        if (mb_strlen($normalized, 'UTF-8') > $maxLength) {
            $normalized = rtrim(mb_substr($normalized, 0, $maxLength, 'UTF-8'));
        }

        return $normalized;
    }

    /** True when the raw value contains a C0/C1 control character (other than tab): rejected before normalizing. */
    public static function hasControlCharacters(string $value): bool
    {
        return preg_match('/[\x{0000}-\x{0008}\x{000A}-\x{001F}\x{007F}-\x{009F}]/u', $value) === 1;
    }

    public static function countLettersAndDigits(string $value): int
    {
        return (int) preg_match_all('/[\p{L}\p{N}]/u', $value);
    }
}
