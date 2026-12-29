<?php

declare(strict_types=1);

namespace App\Dto\Input;

use App\Validator\ShoppingCategoryKey;
use MyDashboard\Shared\Http\InputPayloadTrait;
use OpenApi\Attributes as OA;
use Symfony\Component\Validator\Constraints as Assert;
use Symfony\Component\Validator\Context\ExecutionContextInterface;

/** A product of a shopping list (create/replace). */
#[OA\Schema(required: ['name'])]
final class ProductInput
{
    use InputPayloadTrait;

    #[Assert\NotBlank(normalizer: 'trim')]
    #[Assert\Length(max: 255)]
    #[Assert\Regex(pattern: '/\p{Cc}/u', message: 'This value should not contain control characters.', match: false)]
    #[OA\Property(example: 'Milk')]
    public ?string $name;

    #[Assert\Positive]
    #[OA\Property(default: 1, example: 2)]
    public ?int $qty;

    #[Assert\Length(max: 100)]
    #[OA\Property(description: 'Unit, e.g. "szt", "kg".', nullable: true)]
    public ?string $weight;

    #[Assert\Length(max: 50)]
    #[ShoppingCategoryKey]
    #[OA\Property(nullable: true)]
    public ?string $category;

    #[OA\Property(default: false)]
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
