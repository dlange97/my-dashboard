<?php

declare(strict_types=1);

namespace App\Dto\View;

use OpenApi\Attributes as OA;

/** Instance (workspace) as returned by /auth/instances/resolve and /auth/my-instances. */
#[OA\Schema(required: ['id', 'name', 'subdomain'])]
final class InstanceView
{
    public string $id;
    public string $name;
    public string $subdomain;
}
