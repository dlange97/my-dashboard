<?php

declare(strict_types=1);

namespace App\Dto\Input;

use MyDashboard\Shared\Http\InputPayloadTrait;
use OpenApi\Attributes as OA;
use Symfony\Component\Validator\Constraints as Assert;

/** POST /auth/checkout/{hash}: new instance and its administrator. */
#[OA\Schema(required: ['instanceName', 'instanceSubdomain', 'adminEmail', 'adminPassword'])]
final class CheckoutInput
{
    use InputPayloadTrait;

    #[Assert\NotBlank(normalizer: 'trim')]
    #[Assert\Length(max: 100)]
    #[OA\Property(example: 'Acme')]
    public ?string $instanceName;

    #[Assert\NotBlank(normalizer: 'trim')]
    #[OA\Property(description: 'Lowercase letters, digits and hyphens.', example: 'acme')]
    public ?string $instanceSubdomain;

    #[Assert\NotBlank(normalizer: 'trim')]
    #[OA\Property(example: 'admin@acme.example')]
    public ?string $adminEmail;

    #[Assert\NotBlank]
    #[OA\Property(description: 'At least 8 characters.', format: 'password')]
    public ?string $adminPassword;

    #[Assert\Length(max: 100)]
    #[OA\Property(nullable: true)]
    public ?string $adminFirstName;

    #[Assert\Length(max: 100)]
    #[OA\Property(nullable: true)]
    public ?string $adminLastName;
}
