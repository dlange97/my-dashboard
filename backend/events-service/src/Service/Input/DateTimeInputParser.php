<?php

declare(strict_types=1);

namespace App\Service\Input;

use MyDashboard\Shared\Validation\Violation;

final class DateTimeInputParser
{
    public function parseRequired(mixed $value, string $field): \DateTimeImmutable
    {
        $normalized = trim((string) $value);
        if ($normalized === '') {
            throw Violation::exception($field, 'This value should not be blank.');
        }

        return $this->parse($normalized, $field);
    }

    public function parseNullable(mixed $value, string $field): ?\DateTimeImmutable
    {
        if ($value === null) {
            return null;
        }

        $normalized = trim((string) $value);
        if ($normalized === '') {
            return null;
        }

        return $this->parse($normalized, $field);
    }

    private function parse(string $value, string $field): \DateTimeImmutable
    {
        try {
            // The column keeps wall-clock time without an offset, so every value is converted to UTC first; a value
            // without an offset is read as UTC (PHP default time zone).
            return (new \DateTimeImmutable($value))->setTimezone(new \DateTimeZone('UTC'));
        } catch (\Exception) {
            throw Violation::exception($field, 'This value is not a valid datetime.', $value);
        }
    }
}
