<?php

declare(strict_types=1);

namespace App\Dto\Input;

use MyDashboard\Shared\Http\InputPayloadTrait;
use OpenApi\Attributes as OA;
use Symfony\Component\Validator\Constraints as Assert;

/** PATCH /auth/me: only the sent fields change. */
final class ProfileUpdateInput
{
    use InputPayloadTrait;

    #[OA\Property(description: 'Supported UI language (e.g. `pl`, `en`).', example: 'pl', nullable: true)]
    public ?string $language;

    #[Assert\Length(max: 100)]
    #[OA\Property(nullable: true)]
    public ?string $firstName;

    #[Assert\Length(max: 100)]
    #[OA\Property(nullable: true)]
    public ?string $lastName;

    /** @var array<string, mixed>|null */
    #[OA\Property(
        description: 'Dashboard layout; `null` resets it. `order`: tile ids; `scales`: tile id → number or {x,y} in 0.5–1.5; `hidden`: tile ids hidden by the user (W4). When `hidden` is omitted the stored value is kept.',
        type: 'object',
        nullable: true,
        properties: [
            new OA\Property(property: 'order', type: 'array', items: new OA\Items(type: 'string')),
            new OA\Property(property: 'scales', type: 'object', additionalProperties: true),
            new OA\Property(property: 'hidden', type: 'array', items: new OA\Items(type: 'string')),
        ],
    )]
    public ?array $dashboardLayout;
}
