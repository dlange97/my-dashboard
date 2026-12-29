<?php

declare(strict_types=1);

namespace App\Dto\Input;

use MyDashboard\Shared\Http\InputPayloadTrait;
use OpenApi\Attributes as OA;
use Symfony\Component\Validator\Constraints as Assert;

/** POST|PUT /auth/roles. Slug and permissions of system roles cannot change; unknown permissions are dropped. */
final class RoleInput
{
    use InputPayloadTrait;

    #[Assert\Length(max: 100)]
    #[OA\Property(example: 'Editor')]
    public ?string $name;

    #[Assert\Length(max: 50)]
    #[OA\Property(description: 'Uppercased on save.', example: 'ROLE_EDITOR')]
    public ?string $slug;

    /** @var list<string>|null */
    #[Assert\All([new Assert\Type('string')])]
    #[OA\Property(type: 'array', items: new OA\Items(type: 'string'), nullable: true)]
    public ?array $permissions;
}
