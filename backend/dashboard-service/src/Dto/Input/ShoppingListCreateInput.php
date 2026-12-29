<?php

declare(strict_types=1);

namespace App\Dto\Input;

use App\Shopping\CategoryOrderRules;
use App\Shopping\ShoppingCategory;
use MyDashboard\Shared\Http\InputPayloadTrait;
use OpenApi\Attributes as OA;
use Symfony\Component\Validator\Constraints as Assert;
use Symfony\Component\Validator\Context\ExecutionContextInterface;

/** POST /dashboard/shopping-lists. */
#[OA\Schema(required: ['name'])]
final class ShoppingListCreateInput
{
    use InputPayloadTrait;

    #[Assert\NotBlank]
    #[Assert\Length(max: 255)]
    public ?string $name;

    #[OA\Property(format: 'date', example: '2026-12-31', nullable: true)]
    public ?string $dueDate;

    #[Assert\Choice(choices: ['active', 'archived'])]
    #[OA\Property(enum: ['active', 'archived'], default: 'active')]
    public ?string $status;

    /** @var ProductInput[]|null */
    #[Assert\Valid]
    #[OA\Property(description: 'At most 200 products.')]
    public ?array $products;

    /** @var list<string>|null */
    #[OA\Property(
        description: 'Order of the category groups; categories not listed follow in the default order. null or [] = default order.',
        type: 'array',
        items: new OA\Items(type: 'string', enum: ShoppingCategory::VALUES),
        maxItems: 12,
        uniqueItems: true,
        nullable: true,
    )]
    public ?array $categoryOrder;

    public const MAX_PRODUCTS = 200;

    #[Assert\Callback]
    public function validateLimits(ExecutionContextInterface $context): void
    {
        if ($this->provided('products') && is_array($this->products) && count($this->products) > self::MAX_PRODUCTS) {
            $context->buildViolation('This collection should contain {{ limit }} elements or less.')
                ->setParameter('{{ limit }}', (string) self::MAX_PRODUCTS)
                ->atPath('products')
                ->addViolation();
        }
        if ($this->provided('categoryOrder')) {
            CategoryOrderRules::validate($this->categoryOrder, $context);
        }
    }
}
