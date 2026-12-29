<?php

declare(strict_types=1);

namespace App\Dto\Input;

use MyDashboard\Shared\Http\InputPayloadTrait;
use OpenApi\Attributes as OA;
use Symfony\Component\Validator\Constraints as Assert;

/** PATCH .../products/{productId}/bought (K8). */
#[OA\Schema(required: ['bought'])]
final class ProductBoughtInput
{
    use InputPayloadTrait;

    #[Assert\NotNull]
    public ?bool $bought;
}
