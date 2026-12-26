<?php

declare(strict_types=1);

namespace App\Controller;

use App\Dto\Input\ProductBoughtInput;
use App\Dto\Input\ProductInput;
use App\Dto\Input\ProductUpdateInput;
use App\Dto\Input\ShareInput;
use App\Dto\Input\ShoppingListCreateInput;
use App\Dto\Input\ShoppingListStatusInput;
use App\Dto\Input\ShoppingListUpdateInput;
use App\Dto\Input\SuggestCategoryInput;
use App\Dto\View\ProductView;
use App\Dto\View\ShoppingListView;
use App\Dto\View\SuggestCategoryView;
use App\Entity\ShoppingList;
use App\Service\ShoppingListService;
use App\Shopping\ShoppingCategorySuggester;
use MyDashboard\Shared\EventListener\InstanceRequestListener;
use MyDashboard\Shared\Http\PageRequest;
use MyDashboard\Shared\OpenApi\InstanceHeader;
use MyDashboard\Shared\OpenApi\ListResponse;
use MyDashboard\Shared\OpenApi\PageQuery;
use MyDashboard\Shared\OpenApi\PerPageQuery;
use MyDashboard\Shared\OpenApi\ProblemResponse;
use MyDashboard\Shared\Security\JwtUser;
use Nelmio\ApiDocBundle\Attribute\Model;
use OpenApi\Attributes as OA;
use Symfony\Bundle\FrameworkBundle\Controller\AbstractController;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Attribute\MapRequestPayload;
use Symfony\Component\Routing\Attribute\Route;

#[Route('/dashboard/shopping-lists', name: 'dashboard_shopping_lists_')]
#[OA\Tag(name: 'Shopping lists')]
#[InstanceHeader]
#[ProblemResponse(401)]
#[ProblemResponse(403)]
class ShoppingListController extends AbstractController
{
    public function __construct(
        private readonly ShoppingListService $shoppingListService,
        private readonly ShoppingCategorySuggester $categorySuggester,
    ) {
    }

    #[Route('', name: 'index', methods: ['GET'])]
    #[OA\Get(summary: 'Shopping lists owned by or shared with the user', description: 'Requires `shopping.view`. `?trash=1` lists the trash (K6), always paginated.')]
    #[OA\Parameter(name: 'trash', in: 'query', required: false, description: '1 = list the trash (envelope K3).', schema: new OA\Schema(type: 'boolean'))]
    #[PageQuery]
    #[PerPageQuery]
    #[ListResponse(ShoppingListView::class, 'Shopping lists with products.')]
    public function index(Request $request): JsonResponse
    {
        if ($request->query->getBoolean('trash')) {
            $page  = PageRequest::fromRequest($request);
            $trash = $this->shoppingListService->findTrash($this->getOwnerId(), $page);

            return $this->json($page->envelope(array_map($this->shoppingListService->serializeList(...), $trash['items']), $trash['total']));
        }

        return $this->json(PageRequest::listOrPage(
            $request,
            $this->shoppingListService->findAllByOwner($this->getOwnerId()),
            $this->shoppingListService->serializeList(...),
        ));
    }

    #[Route('', name: 'create', methods: ['POST'])]
    #[OA\Post(summary: 'Create a shopping list (optionally with products)', description: 'Requires `shopping.manage`.')]
    #[OA\Response(response: 201, description: 'Created.', content: new OA\JsonContent(ref: new Model(type: ShoppingListView::class)))]
    #[ProblemResponse(400)]
    #[ProblemResponse(422)]
    public function create(#[MapRequestPayload] ShoppingListCreateInput $input): JsonResponse
    {
        $list = $this->shoppingListService->create($input->toArray(), $this->getOwnerId());

        return $this->json($this->shoppingListService->serializeList($list), Response::HTTP_CREATED);
    }

    /**
     * Declared before every `/{id}` route (SR-2). POST with the name in the body, so product names never
     * reach URLs, nginx access logs or proxies (SR-13). Read-only (changes no data) but requires
     * `shopping.manage` (access_control) because only users who can edit products need it.
     */
    #[Route('/suggest-category', name: 'suggest_category', methods: ['POST'])]
    #[OA\Post(
        summary: 'Suggest a category for a product name',
        description: 'Requires `shopping.manage`. Looks at the caller\'s own products (this instance, own lists, not trashed) first, then at the built-in PL/EN dictionary. Always 200 with `{category, source, confidence}`; `category` is null when nothing matches. Never changes data; the response is `Cache-Control: no-store`. Limit: 60 requests per minute per user.',
    )]
    #[OA\Response(response: 200, description: 'The suggestion (also when nothing matches).', content: new OA\JsonContent(ref: new Model(type: SuggestCategoryView::class)))]
    #[ProblemResponse(400)]
    #[ProblemResponse(422)]
    #[ProblemResponse(429)]
    public function suggestCategory(Request $request, #[MapRequestPayload] SuggestCategoryInput $input): JsonResponse
    {
        $instanceId = $request->attributes->get(InstanceRequestListener::ATTRIBUTE);
        $suggestion = $this->categorySuggester->suggest(trim((string) $input->name), $this->getOwnerId(), is_string($instanceId) ? $instanceId : '');

        $response = $this->json($suggestion->toArray());
        // Cache-Control: no-store comes from NoStoreResponseSubscriber (C24, every API response).
        $response->headers->set('Vary', 'Authorization, Cookie, X-Instance-Id');

        return $response;
    }

    #[Route('/{id:list}', name: 'show', methods: ['GET'])]
    #[OA\Get(summary: 'One shopping list', description: 'Requires `shopping.view` and access (owner or shared).')]
    #[OA\Response(response: 200, description: 'The list.', content: new OA\JsonContent(ref: new Model(type: ShoppingListView::class)))]
    #[ProblemResponse(404)]
    public function show(ShoppingList $list): JsonResponse
    {
        $this->shoppingListService->assertAccessible($list, $this->getOwnerId());

        return $this->json($this->shoppingListService->serializeList($list));
    }

    #[Route('/{id:list}', name: 'update', methods: ['PUT', 'PATCH'])]
    #[OA\Put(summary: 'Update a shopping list (only sent fields)', description: 'Requires `shopping.manage` and access. `products` replaces all products.')]
    #[OA\Patch(summary: 'Update a shopping list (only sent fields)', description: 'Requires `shopping.manage` and access. `products` replaces all products.')]
    #[OA\Response(response: 200, description: 'Updated.', content: new OA\JsonContent(ref: new Model(type: ShoppingListView::class)))]
    #[ProblemResponse(400)]
    #[ProblemResponse(404)]
    #[ProblemResponse(422)]
    public function update(ShoppingList $list, #[MapRequestPayload] ShoppingListUpdateInput $input = new ShoppingListUpdateInput()): JsonResponse
    {
        $this->shoppingListService->assertAccessible($list, $this->getOwnerId());
        $list = $this->shoppingListService->update($list, $input->toArray(), $this->getOwnerId());

        return $this->json($this->shoppingListService->serializeList($list));
    }

    #[Route('/{id:list}', name: 'delete', methods: ['DELETE'])]
    #[OA\Delete(summary: 'Move a shopping list to the trash (K6)', description: 'Owner only. Restorable for 30 days.')]
    #[OA\Response(response: 204, description: 'Moved to the trash.')]
    #[ProblemResponse(404)]
    public function delete(ShoppingList $list): JsonResponse
    {
        $this->shoppingListService->assertOwner($list, $this->getOwnerId());
        $this->shoppingListService->delete($list);

        return $this->json(null, Response::HTTP_NO_CONTENT);
    }

    #[Route('/{id:list}/status', name: 'update_status', methods: ['PATCH'])]
    #[OA\Patch(summary: 'Change the list status', description: 'Requires `shopping.manage` and access.')]
    #[OA\Response(response: 200, description: 'Updated.', content: new OA\JsonContent(ref: new Model(type: ShoppingListView::class)))]
    #[ProblemResponse(400)]
    #[ProblemResponse(404)]
    #[ProblemResponse(422)]
    public function updateStatus(ShoppingList $list, #[MapRequestPayload] ShoppingListStatusInput $input): JsonResponse
    {
        $this->shoppingListService->assertAccessible($list, $this->getOwnerId());
        $updated = $this->shoppingListService->updateStatus($list, (string) $input->status, $this->getOwnerId());

        return $this->json($this->shoppingListService->serializeList($updated));
    }

    #[Route('/{id:list}/products', name: 'add_product', methods: ['POST'])]
    #[OA\Post(summary: 'Add a product to a list', description: 'Requires `shopping.manage` and access.')]
    #[OA\Response(response: 201, description: 'Created.', content: new OA\JsonContent(ref: new Model(type: ProductView::class)))]
    #[ProblemResponse(400)]
    #[ProblemResponse(404)]
    #[ProblemResponse(422)]
    public function addProduct(ShoppingList $list, #[MapRequestPayload] ProductInput $input): JsonResponse
    {
        $this->shoppingListService->assertAccessible($list, $this->getOwnerId());
        $product = $this->shoppingListService->addProduct($list, $input->toArray(), $this->getOwnerId());

        return $this->json($this->shoppingListService->serializeProduct($product), Response::HTTP_CREATED);
    }

    /** Backlog F2: edit one product without replacing the whole list. */
    #[Route('/{listId}/products/{productId}', name: 'update_product', methods: ['PATCH'])]
    #[OA\Patch(summary: 'Update one product (only sent fields)', description: 'Requires `shopping.manage` and access to the list.')]
    #[OA\Response(response: 200, description: 'Updated.', content: new OA\JsonContent(ref: new Model(type: ProductView::class)))]
    #[ProblemResponse(400)]
    #[ProblemResponse(404)]
    #[ProblemResponse(422)]
    public function updateProduct(
        string $listId,
        string $productId,
        #[MapRequestPayload] ProductUpdateInput $input = new ProductUpdateInput(),
    ): JsonResponse {
        $result = $this->shoppingListService->findProductOrFail($listId, $productId);
        $this->shoppingListService->assertAccessible($result['list'], $this->getOwnerId());
        $product = $this->shoppingListService->updateProduct($result['product'], $input->toArray(), $this->getOwnerId());

        return $this->json($this->shoppingListService->serializeProduct($product));
    }

    #[Route('/{listId}/products/{productId}', name: 'remove_product', methods: ['DELETE'])]
    #[OA\Delete(summary: 'Remove a product from a list', description: 'Requires `shopping.manage` and access.')]
    #[OA\Response(response: 204, description: 'Removed.')]
    #[ProblemResponse(404)]
    public function removeProduct(string $listId, string $productId): JsonResponse
    {
        $result = $this->shoppingListService->findProductOrFail($listId, $productId);
        $this->shoppingListService->assertAccessible($result['list'], $this->getOwnerId());
        $this->shoppingListService->removeProduct($result['product']);

        return $this->json(null, Response::HTTP_NO_CONTENT);
    }

    /**
     * K8: tick a product off (or back on). Requires `shopping.view` (access_control) and access
     * to the list (owner or shared). Body: `{ "bought": bool }`. Returns the product.
     */
    #[Route('/{listId}/products/{productId}/bought', name: 'set_product_bought', methods: ['PATCH'])]
    #[OA\Patch(summary: 'Tick a product off or back on (K8)', description: 'Requires only `shopping.view` and access to the list.')]
    #[OA\Response(response: 200, description: 'Updated.', content: new OA\JsonContent(ref: new Model(type: ProductView::class)))]
    #[ProblemResponse(400)]
    #[ProblemResponse(404)]
    #[ProblemResponse(422)]
    public function setProductBought(string $listId, string $productId, #[MapRequestPayload] ProductBoughtInput $input): JsonResponse
    {
        $result = $this->shoppingListService->findProductOrFail($listId, $productId);
        $this->shoppingListService->assertAccessible($result['list'], $this->getOwnerId());
        $product = $this->shoppingListService->setProductBought($result['product'], (bool) $input->bought, $this->getOwnerId());

        return $this->json($this->shoppingListService->serializeProduct($product));
    }

    #[Route('/{id:list}/share', name: 'share', methods: ['POST'])]
    #[OA\Post(summary: 'Share a list with a user', description: 'Owner only. The recipient must be an active user of the same instance (checked in auth-service); unknown, inactive and other-instance users all get 422 `share_target_invalid`. Publishes `ResourceShared` (inbox notification) only for a new recipient; sharing again with the same user is a no-op (200).')]
    #[OA\Response(response: 200, description: 'Shared.', content: new OA\JsonContent(ref: new Model(type: ShoppingListView::class)))]
    #[ProblemResponse(400)]
    #[ProblemResponse(404)]
    #[ProblemResponse(422, 'Validation failed, or `code: share_target_invalid` (recipient is not an active user of this instance).')]
    #[ProblemResponse(503, 'The user directory (auth-service) is unavailable: `code: auth_unavailable`, nothing was shared.')]
    public function share(ShoppingList $list, #[MapRequestPayload] ShareInput $input): JsonResponse
    {
        $this->shoppingListService->assertOwner($list, $this->getOwnerId());
        $updated = $this->shoppingListService->shareWithUser($list, trim((string) $input->userId), $this->getOwnerId());

        return $this->json($this->shoppingListService->serializeList($updated));
    }

    #[Route('/{id:list}/share/{userId}', name: 'unshare', methods: ['DELETE'])]
    #[OA\Delete(summary: 'Stop sharing a list with a user', description: 'Owner only.')]
    #[OA\Response(response: 200, description: 'Unshared.', content: new OA\JsonContent(ref: new Model(type: ShoppingListView::class)))]
    #[ProblemResponse(404)]
    public function unshare(ShoppingList $list, string $userId): JsonResponse
    {
        $this->shoppingListService->assertOwner($list, $this->getOwnerId());

        $updated = $this->shoppingListService->unshareWithUser($list, $userId, $this->getOwnerId());

        return $this->json($this->shoppingListService->serializeList($updated));
    }

    /** K6: restores an item from the owner's trash; 404 when it is not in the trash. */
    #[Route('/{id}/restore', name: 'restore', requirements: ['id' => '\d+'], methods: ['POST'])]
    #[OA\Post(summary: 'Restore a list from the trash (K6)', description: 'Owner only; 404 when the list is not in the trash.')]
    #[OA\Response(response: 200, description: 'Restored.', content: new OA\JsonContent(ref: new Model(type: ShoppingListView::class)))]
    #[ProblemResponse(404)]
    public function restore(int $id): JsonResponse
    {
        return $this->json($this->shoppingListService->serializeList($this->shoppingListService->restore($id, $this->getOwnerId())));
    }

    private function getOwnerId(): string
    {
        /** @var JwtUser $user */
        $user = $this->getUser();

        return $user->getUserId();
    }
}
