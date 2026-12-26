<?php

declare(strict_types=1);

namespace App\Dto\View;

use OpenApi\Attributes as OA;

/** Response model (OpenAPI only) of RoleManagementService::serialize(). */
#[OA\Schema(required: ['id', 'name', 'slug', 'permissions', 'isSystem', 'assignedUsersCount'])]
final class RoleView
{
    public int $id;
    public string $name;
    public string $slug;
    /** @var list<string> */
    public array $permissions;
    public bool $isSystem;
    public int $assignedUsersCount;
}
