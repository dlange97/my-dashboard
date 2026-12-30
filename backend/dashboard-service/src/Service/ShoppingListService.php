<?php

declare(strict_types=1);

namespace App\Service;

use App\Entity\ShoppingList;
use App\Entity\ShoppingListProduct;
use App\Repository\ShoppingListProductRepository;
use App\Repository\ShoppingListRepository;
use App\Service\Input\DateInputParser;
use App\Shopping\ShoppingCategory;
use Doctrine\ORM\EntityManagerInterface;
use MyDashboard\Shared\Http\PageRequest;
use MyDashboard\Shared\Message\ResourceShared;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Validator\Exception\ValidationFailedException;
use Symfony\Component\Validator\Validator\ValidatorInterface;

final class ShoppingListService
{
    public function __construct(
        private readonly ShoppingListRepository $listRepository,
        private readonly ShoppingListProductRepository $productRepository,
        private readonly EntityManagerInterface $em,
        private readonly ValidatorInterface $validator,
        private readonly ActorIdResolver $actorIdResolver,
        private readonly DateInputParser $dateInputParser,
        private readonly SharedResourceAccessService $sharedResourceAccessService,
        private readonly NotificationGateway $notificationGateway,
    ) {
    }

    /** @return ShoppingList[] */
    public function findAllByOwner(string $ownerId): array
    {
        return $this->listRepository->findAllAccessibleByUser($ownerId);
    }

    /**
     * @param array{name: string, dueDate?: string|null, status?: string, categoryOrder?: list<string>|null, products?: array<array-key, array{name: string, qty?: int, weight?: string|null, category?: string|null, bought?: bool}>} $data
     * @throws ValidationFailedException
     */
    public function create(array $data, string $ownerId): ShoppingList
    {
        $list = new ShoppingList();
        $list->setName($data['name']);
        $list->setDueDate($this->dateInputParser->parseNullableDate($data['dueDate'] ?? null, 'dueDate'));
        if (array_key_exists('status', $data)) {
            $list->setStatus((string) $data['status']);
        }
        $list->setOwnerId($ownerId);
        $actorId = $this->actorIdResolver->resolve($ownerId);
        $list->setCreatedBy($actorId);
        $list->setUpdatedBy($actorId);

        if (isset($data['categoryOrder'])) {
            $list->setCategoryOrder($data['categoryOrder']);
        }

        $this->validate($list);

        foreach (array_values($data['products'] ?? []) as $i => $pData) {
            $list->addProduct($this->buildProduct($pData, $i, $ownerId));
        }
        $this->validateProducts($list->getProducts()->toArray());

        $this->listRepository->save($list, true);

        return $list;
    }

    /**
     * @param array{name?: string, dueDate?: string|null, status?: string, categoryOrder?: list<string>|null, products?: array<array-key, array{name?: string, qty?: int, weight?: string|null, category?: string|null, bought?: bool}>|null} $data
     * @throws ValidationFailedException
     */
    public function update(ShoppingList $list, array $data, string $ownerId): ShoppingList
    {
        if (isset($data['name'])) {
            $list->setName($data['name']);
        }

        if (array_key_exists('dueDate', $data)) {
            $list->setDueDate($this->dateInputParser->parseNullableDate($data['dueDate'], 'dueDate'));
        }

        if (isset($data['status'])) {
            $list->setStatus((string) $data['status']);
        }

        if (array_key_exists('categoryOrder', $data)) {
            $list->setCategoryOrder(is_array($data['categoryOrder']) ? $data['categoryOrder'] : null);
        }

        $list->setUpdatedBy($this->actorIdResolver->resolve($ownerId));

        $newProducts = [];
        if (array_key_exists('products', $data) && is_array($data['products'])) {
            foreach ($list->getProducts()->toArray() as $product) {
                $list->removeProduct($product);
                $this->em->remove($product);
            }

            foreach (array_values($data['products']) as $i => $pData) {
                $product = $this->buildProduct($pData, $i, $ownerId);
                $newProducts[] = $product;
                $list->addProduct($product);
            }
        }

        $this->validate($list);
        // Only the products written now are validated: legacy rows with free-text categories stay editable (SR-8).
        $this->validateProducts($newProducts);
        $this->em->flush();

        return $list;
    }

    /** Moves to the trash (K6); purged after 30 days by app:purge-trash. */
    public function delete(ShoppingList $list): void
    {
        $list->moveToTrash(new \DateTimeImmutable());
        $this->em->flush();
    }

    /**
     * Trash of the owner only (K6), newest first.
     *
     * @return array{items: list<ShoppingList>, total: int}
     */
    public function findTrash(string $ownerId, PageRequest $page): array
    {
        /** @var array{items: list<ShoppingList>, total: int} $result */
        $result = $this->listRepository->findTrashPageByOwner($ownerId, $page->perPage, $page->offset());

        return $result;
    }

    /** @throws NotFoundHttpException when the Shopping list is not in the trash of this owner */
    public function restore(int $id, string $ownerId): ShoppingList
    {
        $list = $this->listRepository->findInTrashOfOwner($id, $ownerId);
        if (!$list instanceof ShoppingList) {
            throw new NotFoundHttpException('Shopping list not found in trash.');
        }

        $list->restoreFromTrash();
        $list->setUpdatedBy($this->actorIdResolver->resolve($ownerId));
        $this->em->flush();

        return $list;
    }

    /**
     * @throws ValidationFailedException
     */
    public function updateStatus(ShoppingList $list, string $status, string $ownerId): ShoppingList
    {
        $list->setStatus($status);
        $list->setUpdatedBy($this->actorIdResolver->resolve($ownerId));
        $this->validate($list);
        $this->em->flush();

        return $list;
    }

    /**
     * @param array{name: string, qty?: int, weight?: string|null} $data
     * @throws ValidationFailedException
     */
    public function addProduct(ShoppingList $list, array $data, string $ownerId): ShoppingListProduct
    {
        $product = $this->buildProduct($data, $list->getProducts()->count(), $ownerId);
        $list->addProduct($product);

        $errors = $this->validator->validate($product);
        if (count($errors) > 0) {
            throw new ValidationFailedException($product, $errors);
        }

        $this->em->flush();

        return $product;
    }

    /** K8: the only product mutation allowed with `shopping.view`. */
    public function setProductBought(ShoppingListProduct $product, bool $bought, string $actorId): ShoppingListProduct
    {
        $product->setBought($bought);
        $product->setUpdatedBy($this->actorIdResolver->resolve($actorId));
        $this->em->flush();

        return $product;
    }

    /**
     * Edits one product (backlog F2); only the sent fields change.
     *
     * @param array<string, mixed> $data validated ProductUpdateInput::toArray()
     * @throws ValidationFailedException
     */
    public function updateProduct(ShoppingListProduct $product, array $data, string $actorId): ShoppingListProduct
    {
        if (isset($data['name'])) {
            $product->setName(trim((string) $data['name']));
        }
        if (isset($data['qty'])) {
            $product->setQty((int) $data['qty']);
        }
        if (array_key_exists('weight', $data)) {
            $product->setWeight($data['weight'] !== null ? (string) $data['weight'] : null);
        }
        if (array_key_exists('category', $data)) {
            $product->setCategory($data['category'] !== null ? (string) $data['category'] : null);
        } else {
            // A legacy free-text category is exposed as null (SR-8); saving the product must not fail on it.
            $product->setCategory(ShoppingCategory::canonicalKey($product->getCategory()));
        }
        if (isset($data['bought'])) {
            $product->setBought((bool) $data['bought']);
        }
        $product->setUpdatedBy($this->actorIdResolver->resolve($actorId));

        $errors = $this->validator->validate($product);
        if (count($errors) > 0) {
            throw new ValidationFailedException($product, $errors);
        }

        $this->em->flush();

        return $product;
    }

    public function removeProduct(ShoppingListProduct $product): void
    {
        $this->productRepository->remove($product, true);
    }

    /** @return array{list: ShoppingList, product: ShoppingListProduct} */
    public function findProductOrFail(string $listId, string $productId): array
    {
        $list = $this->listRepository->find($listId);
        if (!$list) {
            throw new NotFoundHttpException('Shopping list not found.');
        }

        $product = $this->productRepository->find($productId);
        if (!$product || $product->getShoppingList() !== $list) {
            throw new NotFoundHttpException('Product not found in this list.');
        }

        return ['list' => $list, 'product' => $product];
    }

    public function assertOwner(ShoppingList $list, string $ownerId): void
    {
        $this->sharedResourceAccessService->assertOwner($list, $ownerId, 'You do not own this shopping list.');
    }

    public function assertAccessible(ShoppingList $list, string $userId): void
    {
        $this->sharedResourceAccessService->assertAccessible($list, $userId, 'You do not have access to this shopping list.');
    }

    public function shareWithUser(ShoppingList $list, string $userId, string $actorId): ShoppingList
    {
        $normalizedUserId = $this->sharedResourceAccessService->normalizeShareTarget(
            $list,
            $userId,
            'Owner already has access to this shopping list.',
        );
        if ($normalizedUserId === null) {
            return $list; // already shared: no write, no second ResourceShared
        }

        $list->addSharedUserId($normalizedUserId);
        $list->setUpdatedBy($this->actorIdResolver->resolve($actorId));

        $this->em->flush();
        $this->notificationGateway->notifyResourceShared(
            ResourceShared::TYPE_SHOPPING_LIST,
            (string) $list->getId(),
            (string) $list->getName(),
            $normalizedUserId,
            $actorId,
            $list->getInstanceId(),
        );

        return $list;
    }

    public function unshareWithUser(ShoppingList $list, string $userId, string $actorId): ShoppingList
    {
        $list->removeSharedUserId($userId);
        $list->setUpdatedBy($this->actorIdResolver->resolve($actorId));
        $this->em->flush();

        return $list;
    }

    /** @return array<string, mixed> */
    public function serializeList(ShoppingList $list): array
    {
        return [
            'id'        => $list->getId(),
            'version'   => $list->getVersion(),
            'name'      => $list->getName(),
            'status'    => $list->getStatus(),
            'dueDate'   => $list->getDueDate()?->format('Y-m-d'),
            'ownerId'   => $list->getOwnerId(),
            'sharedWithUserIds' => $list->getSharedWithUserIds(),
            'createdBy' => $list->getCreatedBy(),
            'products'  => array_map($this->serializeProduct(...), $list->getProducts()->getValues()),
            'categoryOrder' => $list->getCategoryOrder(),
            'createdAt' => $list->getCreatedAt()?->format('c'),
            'updatedAt' => $list->getUpdatedAt()?->format('c'),
            'deletedAt' => $list->getDeletedAt()?->format('c'),
        ];
    }

    /** @return array<string, mixed> */
    public function serializeProduct(ShoppingListProduct $product): array
    {
        return [
            'id'       => $product->getId(),
            'name'     => $product->getName(),
            'qty'      => $product->getQty(),
            'weight'   => $product->getWeight(),
            'category' => ShoppingCategory::canonicalKey($product->getCategory()),
            'bought'   => $product->isBought(),
            'position' => $product->getPosition(),
            'createdBy' => $product->getCreatedBy(),
        ];
    }

    /**
     * @param array{name?: string, qty?: int, weight?: string|null, category?: string|null, bought?: bool} $data
     */
    private function buildProduct(array $data, int $position, string $ownerId): ShoppingListProduct
    {
        $product = new ShoppingListProduct();
        $product->setName(trim($data['name'] ?? ''));
        $product->setQty((int) ($data['qty'] ?? 1));
        $product->setWeight($data['weight'] ?? null);
        $product->setCategory($data['category'] ?? null);
        $product->setBought((bool) ($data['bought'] ?? false));
        $product->setPosition($position);
        $actorId = $this->actorIdResolver->resolve($ownerId);
        $product->setCreatedBy($actorId);
        $product->setUpdatedBy($actorId);

        return $product;
    }

    /**
     * Entity-level validation of products written in this request (no database access).
     *
     * @param list<ShoppingListProduct> $products
     * @throws ValidationFailedException
     */
    private function validateProducts(array $products): void
    {
        foreach ($products as $product) {
            $errors = $this->validator->validate($product);
            if (count($errors) > 0) {
                throw new ValidationFailedException($product, $errors);
            }
        }
    }

    /** @throws ValidationFailedException */
    private function validate(ShoppingList $list): void
    {
        $errors = $this->validator->validate($list);
        if (count($errors) > 0) {
            throw new ValidationFailedException($list, $errors);
        }
    }
}
