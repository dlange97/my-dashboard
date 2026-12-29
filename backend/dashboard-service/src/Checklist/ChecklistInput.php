<?php

declare(strict_types=1);

namespace App\Checklist;

/**
 * Field rules of checklist input (C0 §2.8, SR-C7/SR-C9/SR-C10). Plain text only: valid UTF-8 (the decoder
 * substitutes invalid bytes with U+FFFD, which is rejected here), no control characters (a line feed only where
 * `multiline`), no bidi overrides or isolates. Errors name the field and the limit, never the value.
 */
final class ChecklistInput
{
    /** RFC 9562 UUID version 7, canonical lower case. */
    public const UUID_V7 = '/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\z/';

    /** Device id: any RFC 9562 UUID (versions 1-8), canonical lower case (SR-C19 recommends v4). */
    public const UUID_ANY = '/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\z/';

    /** Lexicographic rank key, compared with a binary collation. */
    public const POSITION = '/^[0-9A-Za-z]{1,64}\z/';

    /** ISO 8601 date-time with a zone, as sent by the clients (informational only, SR-C20). */
    public const DATE_TIME = '/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})\z/';

    private const FORBIDDEN_SINGLE_LINE = '/[\x{0000}-\x{001F}\x{007F}-\x{009F}\x{202A}-\x{202E}\x{2066}-\x{2069}\x{FFFD}]/u';
    private const FORBIDDEN_MULTILINE = '/[\x{0000}-\x{0009}\x{000B}-\x{001F}\x{007F}-\x{009F}\x{202A}-\x{202E}\x{2066}-\x{2069}\x{FFFD}]/u';

    public static function isUuidV7(mixed $value): bool
    {
        return is_string($value) && preg_match(self::UUID_V7, $value) === 1;
    }

    public static function uuidV7(mixed $value, string $path): string
    {
        if (!self::isUuidV7($value)) {
            throw OpRejection::invalid($path, 'Must be a lower-case UUID v7.');
        }

        /** @var string $value */
        return $value;
    }

    public static function nullableUuidV7(mixed $value, string $path): ?string
    {
        return $value === null ? null : self::uuidV7($value, $path);
    }

    public static function text(mixed $value, string $path, int $min, int $max, bool $multiline = false): string
    {
        if (!is_string($value)) {
            throw OpRejection::invalid($path, 'Must be a string.', $max, $min);
        }
        if ($multiline) {
            $value = str_replace("\r\n", "\n", $value);
        }
        if (preg_match('//u', $value) !== 1 || preg_match($multiline ? self::FORBIDDEN_MULTILINE : self::FORBIDDEN_SINGLE_LINE, $value) === 1) {
            throw OpRejection::invalid($path, 'Contains characters that are not allowed.', $max, $min);
        }
        $value = trim($value);
        $length = mb_strlen($value);
        if ($length < $min || $length > $max) {
            throw OpRejection::invalid($path, sprintf('Must be between %d and %d characters.', $min, $max), $max, $min);
        }

        return $value;
    }

    /** Optional text: null and the empty string are stored as null. */
    public static function optionalText(mixed $value, string $path, int $max, bool $multiline = false): ?string
    {
        if ($value === null || $value === '') {
            return null;
        }
        $text = self::text($value, $path, 0, $max, $multiline);

        return $text === '' ? null : $text;
    }

    public static function position(mixed $value, string $path): string
    {
        if (!is_string($value) || preg_match(self::POSITION, $value) !== 1) {
            throw OpRejection::invalid($path, 'Must be 1-64 characters [0-9A-Za-z].', 64, 1);
        }

        return $value;
    }

    public static function bool(mixed $value, string $path): bool
    {
        if (!is_bool($value)) {
            throw OpRejection::invalid($path, 'Must be a boolean.');
        }

        return $value;
    }

    /**
     * @return array<string, mixed>
     */
    public static function object(mixed $value, string $path): array
    {
        if ($value === [] || $value === null) {
            return [];
        }
        if (!is_array($value) || array_is_list($value)) {
            throw OpRejection::invalid($path, 'Must be an object.');
        }

        /** @var array<string, mixed> $value */
        return $value;
    }

    /**
     * @return list<mixed>
     */
    public static function list(mixed $value, string $path, int $max): array
    {
        if ($value === null) {
            return [];
        }
        if (!is_array($value) || !array_is_list($value)) {
            throw OpRejection::invalid($path, 'Must be an array.', $max);
        }

        return $value;
    }

    /**
     * Deny unknown (SR-C9): server fields (`ownerUserId`, `instanceId`, `version`, `*At`, `*ByUserId`) are simply
     * not in any allowlist.
     *
     * @param array<array-key, mixed> $data
     * @param list<string>            $allowed
     */
    public static function allowOnly(array $data, array $allowed, string $prefix): void
    {
        foreach (array_keys($data) as $key) {
            if (!in_array((string) $key, $allowed, true)) {
                throw OpRejection::invalid($prefix . '.' . $key, 'Unknown field.');
            }
        }
    }

    public static function clientAt(mixed $value, string $path): ?\DateTimeImmutable
    {
        if ($value === null) {
            return null;
        }
        if (!is_string($value) || preg_match(self::DATE_TIME, $value) !== 1) {
            throw OpRejection::invalid($path, 'Must be an ISO 8601 date-time with a time zone.');
        }
        try {
            $at = new \DateTimeImmutable($value);
        } catch (\Exception) {
            throw OpRejection::invalid($path, 'Must be an ISO 8601 date-time with a time zone.');
        }

        return $at->setTimezone(new \DateTimeZone('UTC'));
    }
}
