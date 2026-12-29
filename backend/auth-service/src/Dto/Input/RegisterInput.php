<?php

declare(strict_types=1);

namespace App\Dto\Input;

use MyDashboard\Shared\Http\InputPayloadTrait;
use OpenApi\Attributes as OA;
use Symfony\Component\Validator\Constraints as Assert;

/** POST /auth/register (administrator creates an active account). */
#[OA\Schema(required: ['email', 'password'])]
final class RegisterInput
{
    use InputPayloadTrait;

    #[Assert\NotBlank(normalizer: 'trim')]
    #[OA\Property(example: 'jane@example.com')]
    public ?string $email;

    #[Assert\NotBlank]
    #[OA\Property(description: 'At least 8 characters.', format: 'password')]
    public ?string $password;

    #[Assert\Length(max: 100)]
    #[OA\Property(nullable: true)]
    public ?string $firstName;

    #[Assert\Length(max: 100)]
    #[OA\Property(nullable: true)]
    public ?string $lastName;
}
