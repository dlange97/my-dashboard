<?php

declare(strict_types=1);

namespace App\Dto\Input;

use App\Validator\ShoppingCategoryKey;
use MyDashboard\Shared\Http\InputPayloadTrait;
use OpenApi\Attributes as OA;
use Symfony\Component\Validator\Constraints as Assert;
use Symfony\Component\Validator\Context\ExecutionContextInterface;

/** PATCH /dashboard/shopping-lists/{listId}/products/{productId}: only the sent fields change. */
final class ProductUpdateInput
{
    use InputPayloadTrait;

    #[Assert\NotBlank(allowNull: true, normalizer: 'trim')]
    #[Assert\Length(max: 255)]
    #[Assert\Regex(pattern: '/\p{Cc}/u', message: 'This value should not contain control characters.', match: false)]
    public ?string $name;

    #[Assert\Positive]
    #[OA\Property(description: 'Quantity 1-9999.')]
    public ?int $qty;

    #[Assert\Length(max: 100)]
    #[OA\Property(nullable: true)]
    public ?string $weight;

    #[ShoppingCategoryKey]
    #[OA\Property(description: 'One of the keys in ShoppingCategory (dairy, meat, fruits, vegetables, bakery, beverages, snacks, frozen, spices, household, hygiene, other) or null = no category; anything else is 422.', nullable: true)]
    public ?string $category;

    public ?bool $bought;

    public const MAX_QTY = 9999;

    /** A custom check (not Range/LessThanOrEqual): see ShoppingCategoryKey on why request bounds stay out of the OpenAPI schema. */
    #[Assert\Callback]
    public function validateQuantity(ExecutionContextInterface $context): void
    {
        if ($this->provided('qty') && $this->qty !== null && $this->qty > self::MAX_QTY) {
            $context->buildViolation('This value should be {{ compared_value }} or less.')
                ->setParameter('{{ compared_value }}', (string) self::MAX_QTY)
                ->atPath('qty')
                ->addViolation();
        }
    }
}
