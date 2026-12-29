<?php

declare(strict_types=1);

namespace App\Validator;

use Symfony\Component\Validator\Exception\ValidationFailedException;
use Symfony\Component\Validator\Validator\ValidatorInterface;

final class EntityValidator
{
    public function __construct(private readonly ValidatorInterface $validator)
    {
    }

    /** @throws ValidationFailedException rendered as 422 problem+json with `violations` (K2) */
    public function validateOrFail(object $entity): void
    {
        $violations = $this->validator->validate($entity);

        if (count($violations) > 0) {
            throw new ValidationFailedException($entity, $violations);
        }
    }
}
