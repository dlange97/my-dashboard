<?php

declare(strict_types=1);

namespace App\Dto\View;

use OpenApi\Attributes as OA;

/** Response model (OpenAPI only) of UserSerializer::serialize(); kept in sync by ApiContractTest. */
#[OA\Schema(required: ['id', 'email', 'roles', 'status', 'permissions', 'instances'])]
final class UserView
{
    public string $id;
    public string $email;
    public ?string $firstName;
    public ?string $lastName;
    /** @var list<string> */
    public array $roles;
    #[OA\Property(enum: ['active', 'inactive', 'invited', 'invite_accepted'])]
    public string $status;
    public ?string $language;
    #[OA\Property(format: 'date-time')]
    public ?string $createdAt;
    /** @var array<string, mixed>|null */
    #[OA\Property(
        description: '`order`, `scales` and optional `hidden` (W4); null = default layout.',
        type: 'object',
        nullable: true,
        properties: [
            new OA\Property(property: 'order', type: 'array', items: new OA\Items(type: 'string')),
            new OA\Property(property: 'scales', type: 'object', additionalProperties: true),
            new OA\Property(property: 'hidden', type: 'array', items: new OA\Items(type: 'string')),
        ],
    )]
    public ?array $dashboardLayout;
    /** @var list<string> */
    public array $permissions;
    #[OA\Property(description: 'Set only when the user belongs to exactly one instance (K4).')]
    public ?string $instanceId;
    /** @var list<string> */
    public array $instances;
}
