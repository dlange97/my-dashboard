<?php

declare(strict_types=1);

namespace App\Dto\Input;

use MyDashboard\Shared\Http\InputPayloadTrait;
use OpenApi\Attributes as OA;
use Symfony\Component\Validator\Constraints as Assert;

/** PATCH /auth/users/{id}/role. */
#[OA\Schema(required: ['role'])]
final class RoleAssignInput
{
    use InputPayloadTrait;

    #[Assert\NotBlank]
    #[OA\Property(description: 'Role slug.', example: 'ROLE_USER')]
    public ?string $role;
}
