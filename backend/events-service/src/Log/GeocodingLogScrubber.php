<?php

declare(strict_types=1);

namespace App\Log;

use Monolog\LogRecord;
use Monolog\Processor\ProcessorInterface;

/**
 * GEO-31: framework log lines carry the request URI (RouterListener "Matched route" with `request_uri`, error
 * lines with the URL). For the geocoding routes the query string IS the user's search text or the coordinates,
 * so it is cut from every string in the message, context and extra of every record, in every channel.
 */
final class GeocodingLogScrubber implements ProcessorInterface
{
    /** G1-S07: also non-canonical spellings (`/events//geocode/...`, trailing slash, encoded letters). */
    private const PATTERN = '#(/+events/+geocode[^?\s"\'<>]*)\?[^\s"\'<>]*#';
    private const MENTION = '#/+events/+geocode#';
    private const REPLACEMENT = '$1?[redacted]';

    public function __invoke(LogRecord $record): LogRecord
    {
        if (!$this->mentionsGeocoding($record)) {
            return $record;
        }

        return $record->with(
            message: self::scrub($record->message),
            context: self::scrubArray($record->context),
            extra: self::scrubArray($record->extra),
        );
    }

    private function mentionsGeocoding(LogRecord $record): bool
    {
        if (preg_match(self::MENTION, $record->message) === 1) {
            return true;
        }

        return preg_match(self::MENTION, (string) json_encode([$record->context, $record->extra], JSON_PARTIAL_OUTPUT_ON_ERROR | JSON_UNESCAPED_SLASHES)) === 1;
    }

    private static function scrub(string $value): string
    {
        return (string) preg_replace(self::PATTERN, self::REPLACEMENT, $value);
    }

    /**
     * @param array<mixed> $values
     *
     * @return array<mixed>
     */
    private static function scrubArray(array $values): array
    {
        foreach ($values as $key => $value) {
            if (is_string($value)) {
                $values[$key] = self::scrub($value);
            } elseif (is_array($value)) {
                $values[$key] = self::scrubArray($value);
            } elseif ($value instanceof \Throwable && preg_match(self::MENTION, $value->getMessage()) === 1) {
                $values[$key] = $value::class . ': ' . self::scrub($value->getMessage());
            }
        }

        return $values;
    }
}
