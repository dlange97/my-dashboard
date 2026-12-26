<?php

declare(strict_types=1);

namespace App\Validator;

use App\Shopping\ShoppingCategory;
use Symfony\Component\Validator\Constraint;
use Symfony\Component\Validator\ConstraintValidator;
use Symfony\Component\Validator\Exception\UnexpectedTypeException;

final class ShoppingCategoryKeyValidator extends ConstraintValidator
{
    public function validate(mixed $value, Constraint $constraint): void
    {
        if (!$constraint instanceof ShoppingCategoryKey) {
            throw new UnexpectedTypeException($constraint, ShoppingCategoryKey::class);
        }

        if ($value === null) {
            return;
        }

        // Exact match only: no trim, no case folding; non-strings are rejected.
        if (!is_string($value) || ShoppingCategory::tryFrom($value) === null) {
            $this->context->buildViolation($constraint->message)->addViolation();
        }
    }
}
