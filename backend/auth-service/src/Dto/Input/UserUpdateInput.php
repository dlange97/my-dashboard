<?php

declare(strict_types=1);

namespace App\Dto\Input;

use MyDashboard\Shared\Http\InputPayloadTrait;
use OpenApi\Attributes as OA;
use Symfony\Component\Validator\Constraints as Assert;

/** PATCH /auth/users/{id}: only the sent fields change. */
final class UserUpdateInput
{
    use InputPayloadTrait;

    #[OA\Property(nullable: true)]
    public ?string $email;

    #[Assert\Length(max: 100)]
    #[OA\Property(nullable: true)]
    public ?string $firstName;

    #[Assert\Length(max: 100)]
    #[OA\Property(nullable: true)]
    public ?string $lastName;

    #[OA\Property(description: 'Role slug.', nullable: true)]
    public ?string $role;

    #[OA\Property(nullable: true, example: 'pl')]
    public ?string $language;
}
