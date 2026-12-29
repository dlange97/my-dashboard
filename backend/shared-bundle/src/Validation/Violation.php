<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Validation;

use Symfony\Component\Validator\ConstraintViolation;
use Symfony\Component\Validator\ConstraintViolationList;
use Symfony\Component\Validator\Exception\ValidationFailedException;

/**
 * Domain-level field error raised by a service (e.g. "unsupported role"). The ExceptionListener
 * renders it like any other validation error: 422 problem+json with `violations` (contract K2).
 */
final class Violation
{
    public static function exception(string $propertyPath, string $message, mixed $invalidValue = null): ValidationFailedException
    {
        $list = new ConstraintViolationList([
            new ConstraintViolation($message, $message, [], null, $propertyPath, $invalidValue),
        ]);

        return new ValidationFailedException($invalidValue, $list);
    }
}
