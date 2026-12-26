<?php

declare(strict_types=1);

namespace App\Dto\View;

use OpenApi\Attributes as OA;

/** Response model (OpenAPI only) of UserSerializer::serializeForList(); kept in sync by ApiContractTest. */
#[OA\Schema(required: ['id', 'email', 'roles', 'status'])]
final class UserListItemView
{
    public string $id;
    public string $email;
    public ?string $firstName;
    public ?string $lastName;
    /** @var list<string> */
    #[OA\Property(description: 'Role slugs (always includes ROLE_USER).')]
    public array $roles;
    #[OA\Property(enum: ['active', 'inactive', 'invited', 'invite_accepted'])]
    public string $status;
    public ?string $language;
    #[OA\Property(format: 'date-time')]
    public ?string $createdAt;
}
