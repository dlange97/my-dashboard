<?php

declare(strict_types=1);

namespace App\Dto\Input;

use MyDashboard\Shared\Http\InputPayloadTrait;
use OpenApi\Attributes as OA;
use Symfony\Component\Validator\Constraints as Assert;

/** POST .../{id}/share: share a resource with a user of the same instance. */
#[OA\Schema(required: ['userId'])]
final class ShareInput
{
    use InputPayloadTrait;

    #[Assert\NotBlank(normalizer: 'trim')]
    #[Assert\Length(max: 64)]
    #[Assert\Regex(pattern: '/^[A-Za-z0-9_-]+$/', message: 'User ID contains invalid characters.', normalizer: 'trim')]
    #[OA\Property(description: 'ID of the user to share with.')]
    public ?string $userId;
}
