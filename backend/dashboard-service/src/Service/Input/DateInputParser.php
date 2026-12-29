<?php

declare(strict_types=1);

namespace App\Service\Input;

use MyDashboard\Shared\Validation\Violation;

final class DateInputParser
{
    public function parseNullableDate(mixed $value, string $field): ?\DateTimeImmutable
    {
        if ($value === null) {
            return null;
        }

        $normalized = trim((string) $value);
        if ($normalized === '') {
            return null;
        }

        $parsed = \DateTimeImmutable::createFromFormat('!Y-m-d', $normalized);
        if ($parsed !== false) {
            return $parsed;
        }

        try {
            return new \DateTimeImmutable($normalized);
        } catch (\Exception) {
            throw Violation::exception($field, 'This value is not a valid date.', $value);
        }
    }
}
