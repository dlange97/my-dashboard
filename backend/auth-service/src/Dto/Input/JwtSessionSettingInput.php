<?php

declare(strict_types=1);

namespace App\Dto\Input;

use MyDashboard\Shared\Http\InputPayloadTrait;
use OpenApi\Attributes as OA;
use Symfony\Component\Validator\Constraints as Assert;

/** POST|PUT|PATCH /auth/settings/jwt-session: `ttlSeconds` wins over `ttlDays`; one of them is required on create. */
final class JwtSessionSettingInput
{
    use InputPayloadTrait;

    #[Assert\Length(max: 100)]
    #[OA\Property(nullable: true, example: 'Default')]
    public ?string $name;

    #[Assert\Positive]
    #[OA\Property(nullable: true, example: 604800)]
    public ?int $ttlSeconds;

    #[Assert\Positive]
    #[OA\Property(nullable: true, example: 7)]
    public int|float|null $ttlDays;
}
