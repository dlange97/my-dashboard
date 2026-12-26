<?php

declare(strict_types=1);

namespace App\Dto\Input;

use MyDashboard\Shared\Http\InputPayloadTrait;
use OpenApi\Attributes as OA;
use Symfony\Component\Validator\Constraints as Assert;

/** POST /auth/users: `password` is required unless `inviteUser` is true. */
#[OA\Schema(required: ['email'])]
final class UserCreateInput
{
    use InputPayloadTrait;

    #[Assert\NotBlank(normalizer: 'trim')]
    #[OA\Property(example: 'jane@example.com')]
    public ?string $email;

    #[OA\Property(description: 'At least 8 characters; ignored when `inviteUser` is true.', format: 'password', nullable: true)]
    public ?string $password;

    #[Assert\Length(max: 100)]
    #[OA\Property(nullable: true)]
    public ?string $firstName;

    #[Assert\Length(max: 100)]
    #[OA\Property(nullable: true)]
    public ?string $lastName;

    #[OA\Property(description: 'Role slug; default `ROLE_USER`.', nullable: true, example: 'ROLE_USER')]
    public ?string $role;

    #[OA\Property(description: 'Create an invited account and send the invitation (UserInvited).', nullable: true)]
    public ?bool $inviteUser;
}
