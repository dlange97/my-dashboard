<?php

declare(strict_types=1);

namespace App\Dto\Input;

use MyDashboard\Shared\Http\InputPayloadTrait;
use OpenApi\Attributes as OA;
use Symfony\Component\Validator\Constraints as Assert;

/** POST /auth/invite/{token}: sets the password of the invited account. */
#[OA\Schema(required: ['password'])]
final class InviteAcceptInput
{
    use InputPayloadTrait;

    #[Assert\NotBlank]
    #[OA\Property(description: 'At least 8 characters.', format: 'password')]
    public ?string $password;
}
