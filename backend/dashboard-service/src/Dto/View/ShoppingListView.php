<?php

declare(strict_types=1);

namespace App\Dto\View;

use App\Shopping\ShoppingCategory;
use Nelmio\ApiDocBundle\Attribute\Model;
use OpenApi\Attributes as OA;

/** Response model (OpenAPI only) of ShoppingListService::serializeList(); kept in sync by ViewContractTest. */
#[OA\Schema(required: ['id', 'version', 'name', 'status', 'ownerId', 'sharedWithUserIds', 'products', 'categoryOrder'])]
final class ShoppingListView
{
    public int $id;
    /** L2 (SR-L18): change counter of this aggregate, +1 per committed change; live events carry the same number. */
    #[OA\Property(minimum: 1)]
    public int $version;
    public string $name;
    #[OA\Property(enum: ['active', 'archived'])]
    public string $status;
    #[OA\Property(format: 'date')]
    public ?string $dueDate;
    public string $ownerId;
    /** @var list<string> */
    public array $sharedWithUserIds;
    public ?string $createdBy;
    /** @var list<ProductView> */
    #[OA\Property(type: 'array', items: new OA\Items(ref: new Model(type: ProductView::class)))]
    public array $products;
    /** @var list<string>|null */
    #[OA\Property(
        description: 'Order of the category groups (null = default order); categories not listed follow in the default order.',
        type: 'array',
        items: new OA\Items(type: 'string', enum: ShoppingCategory::VALUES),
        maxItems: 12,
        uniqueItems: true,
        nullable: true,
    )]
    public ?array $categoryOrder;
    #[OA\Property(format: 'date-time')]
    public ?string $createdAt;
    #[OA\Property(format: 'date-time')]
    public ?string $updatedAt;
    #[OA\Property(format: 'date-time')]
    public ?string $deletedAt;
}
