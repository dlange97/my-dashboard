<?php

declare(strict_types=1);

namespace App\Tracking;

/** Plain, bounded text from users and from the web (SR-T02, SR-T04, SR-T22). */
final class TextCleaner
{
    public static function clean(string $value, int $maxLength): string
    {
        $value = mb_scrub($value, 'UTF-8');
        // Control, format (bidi, zero width), private use: gone.
        $value = preg_replace('/[\p{Cc}\p{Cf}\p{Co}]+/u', ' ', $value) ?? '';
        $value = trim(preg_replace('/[\s\p{Z}]+/u', ' ', $value) ?? '');

        return mb_substr($value, 0, $maxLength);
    }

    /** Note of a user: plain text that keeps its line breaks (SR-ZB09). Not shortened: the caller refuses a long one. */
    public static function note(string $value): string
    {
        $value = preg_replace('/\r\n?|[\x{85}\x{2028}\x{2029}]/u', "\n", mb_scrub($value, 'UTF-8')) ?? '';
        $value = str_replace("\t", ' ', $value);

        return trim(preg_replace('/(?:(?!\n)[\p{Cc}\p{Cf}\p{Co}])+/u', '', $value) ?? '');
    }

    /** Text found on the web: additionally without e-mail addresses and phone numbers of third parties. */
    public static function fromWeb(string $value, int $maxLength): string
    {
        $value = preg_replace('/[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.\p{L}{2,}/u', '…', $value) ?? '';
        $value = preg_replace('/(?<![\d\p{L}])(?:\+48[\s-]?)?\d{3}[\s-]\d{3}[\s-]\d{3}(?![\d\p{L}])|(?<![\d\p{L}])\+?\d{9,11}(?![\d\p{L}])/u', '…', $value) ?? '';

        return self::clean($value, $maxLength);
    }
}
