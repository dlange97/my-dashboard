<?php

declare(strict_types=1);

namespace App\Dto\Input;

use MyDashboard\Shared\Http\InputPayloadTrait;
use OpenApi\Attributes as OA;
use Symfony\Component\Validator\Constraints as Assert;

/** POST /auth/request-access (K9). */
#[OA\Schema(required: ['email'])]
final class RequestAccessInput
{
    use InputPayloadTrait;

    #[Assert\NotBlank(normalizer: 'trim')]
    #[Assert\Email]
    #[Assert\Length(max: 180)]
    #[OA\Property(example: 'jane@example.com')]
    public ?string $email;

    #[Assert\Length(max: 100)]
    #[OA\Property(nullable: true)]
    public ?string $firstName;

    #[Assert\Length(max: 100)]
    #[OA\Property(nullable: true)]
    public ?string $lastName;

    #[Assert\Length(max: 500)]
    #[OA\Property(nullable: true)]
    public ?string $message;

    #[Assert\Regex(
        pattern: '/^[a-z0-9]([a-z0-9\-]{0,61}[a-z0-9])?$/',
        message: 'Subdomain must contain only lowercase letters, digits and hyphens.',
        normalizer: 'strtolower',
    )]
    #[OA\Property(
        description: 'Workspace (instance subdomain). Used only when the host carries no subdomain (localhost, app.*, mobile); the subdomain of the host wins.',
        example: 'acme',
        nullable: true,
    )]
    public ?string $subdomain;
}
