<?php

declare(strict_types=1);

namespace App\Controller;

use App\Dto\Input\ShareInput;
use App\Dto\Input\TodoChecklistRunInput;
use App\Dto\Input\TodoShoppingListInput;
use App\Dto\Input\TodoCreateInput;
use App\Dto\Input\TodoUpdateInput;
use App\Dto\View\TodoView;
use App\Entity\TodoItem;
use App\Service\TodoLinkService;
use App\Service\TodoService;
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

#[Route('/dashboard/todos', name: 'dashboard_todos_')]
#[OA\Tag(name: 'Todos')]
#[InstanceHeader]
#[ProblemResponse(401)]
#[ProblemResponse(403)]
class TodoController extends AbstractController
{
    public function __construct(
        private readonly TodoService $todoService,
        private readonly TodoLinkService $todoLinks,
    ) {
    }

    #[Route('', name: 'index', methods: ['GET'])]
    #[OA\Get(summary: 'Todos owned by or shared with the user', description: 'Requires `todos.view`. `?trash=1` lists the trash (K6), always paginated.')]
    #[OA\Parameter(name: 'trash', in: 'query', required: false, description: '1 = list the trash (envelope K3).', schema: new OA\Schema(type: 'boolean'))]
    #[PageQuery]
    #[PerPageQuery]
    #[ListResponse(TodoView::class, 'Todos.')]
    public function index(Request $request): JsonResponse
    {
        if ($request->query->getBoolean('trash')) {
            $page  = PageRequest::fromRequest($request);
            $trash = $this->todoService->findTrash($this->getOwnerId(), $page);

            return $this->json($page->envelope(array_map($this->serializer($trash['items']), $trash['items']), $trash['total']));
        }

        $items = $this->todoService->findAllByOwner($this->getOwnerId());

        return $this->json(PageRequest::listOrPage($request, $items, $this->serializer($items)));
    }

    #[Route('', name: 'create', methods: ['POST'])]
    #[OA\Post(summary: 'Create a todo', description: 'Requires `todos.manage`.')]
    #[OA\Response(response: 201, description: 'Created.', content: new OA\JsonContent(ref: new Model(type: TodoView::class)))]
    #[ProblemResponse(400)]
    #[ProblemResponse(422)]
    public function create(#[MapRequestPayload] TodoCreateInput $input): JsonResponse
    {
        $item = $this->todoService->create($input->toArray(), $this->getOwnerId());

        return $this->json($this->view($item), Response::HTTP_CREATED);
    }

    #[Route('/{id:item}', name: 'update', methods: ['PUT', 'PATCH'])]
    #[OA\Put(summary: 'Update a todo (only sent fields)', description: 'Requires `todos.manage` and access (owner or shared).')]
    #[OA\Patch(summary: 'Update a todo (only sent fields)', description: 'Requires `todos.manage` and access (owner or shared).')]
    #[OA\Response(response: 200, description: 'Updated.', content: new OA\JsonContent(ref: new Model(type: TodoView::class)))]
    #[ProblemResponse(400)]
    #[ProblemResponse(404)]
    #[ProblemResponse(422)]
    public function update(TodoItem $item, #[MapRequestPayload] TodoUpdateInput $input = new TodoUpdateInput()): JsonResponse
    {
        $this->todoService->assertAccessible($item, $this->getOwnerId());
        $item = $this->todoService->update($item, $input->toArray(), $this->getOwnerId());

        return $this->json($this->view($item));
    }

    #[Route('/{id:item}', name: 'delete', methods: ['DELETE'])]
    #[OA\Delete(summary: 'Move a todo to the trash (K6)', description: 'Owner only. Restorable for 30 days.')]
    #[OA\Response(response: 204, description: 'Moved to the trash.')]
    #[ProblemResponse(404)]
    public function delete(TodoItem $item): JsonResponse
    {
        $this->todoService->assertOwner($item, $this->getOwnerId());
        $this->todoService->delete($item);

        return $this->json(null, Response::HTTP_NO_CONTENT);
    }

    #[Route('/{id:item}/toggle', name: 'toggle', methods: ['PATCH'])]
    #[OA\Patch(summary: 'Toggle the done flag', description: 'Requires `todos.manage` and access. No body.')]
    #[OA\Response(response: 200, description: 'Toggled.', content: new OA\JsonContent(ref: new Model(type: TodoView::class)))]
    #[ProblemResponse(404)]
    public function toggle(TodoItem $item): JsonResponse
    {
        $this->todoService->assertAccessible($item, $this->getOwnerId());
        $item = $this->todoService->toggle($item, $this->getOwnerId());

        return $this->json($this->view($item));
    }

    #[Route('/{id:item}/share', name: 'share', methods: ['POST'])]
    #[OA\Post(summary: 'Share a todo with a user', description: 'Owner only. The recipient must be an active user of the same instance (checked in auth-service); unknown, inactive and other-instance users all get 422 `share_target_invalid`. Publishes `ResourceShared` (inbox notification) only for a new recipient; sharing again with the same user is a no-op (200).')]
    #[OA\Response(response: 200, description: 'Shared.', content: new OA\JsonContent(ref: new Model(type: TodoView::class)))]
    #[ProblemResponse(400)]
    #[ProblemResponse(404)]
    #[ProblemResponse(422, 'Validation failed, or `code: share_target_invalid` (recipient is not an active user of this instance).')]
    #[ProblemResponse(503, 'The user directory (auth-service) is unavailable: `code: auth_unavailable`, nothing was shared.')]
    public function share(TodoItem $item, #[MapRequestPayload] ShareInput $input): JsonResponse
    {
        $this->todoService->assertOwner($item, $this->getOwnerId());
        $updated = $this->todoService->shareWithUser($item, trim((string) $input->userId), $this->getOwnerId());

        return $this->json($this->view($updated));
    }

    #[Route('/{id:item}/share/{userId}', name: 'unshare', methods: ['DELETE'])]
    #[OA\Delete(summary: 'Stop sharing a todo with a user', description: 'Owner only.')]
    #[OA\Response(response: 200, description: 'Unshared.', content: new OA\JsonContent(ref: new Model(type: TodoView::class)))]
    #[ProblemResponse(404)]
    public function unshare(TodoItem $item, string $userId): JsonResponse
    {
        $this->todoService->assertOwner($item, $this->getOwnerId());

        $updated = $this->todoService->unshareWithUser($item, $userId, $this->getOwnerId());

        return $this->json($this->view($updated));
    }

    #[Route('/{id:item}/shopping-list', name: 'attach_shopping_list', methods: ['PUT'])]
    #[OA\Put(summary: 'Attach a shopping list to a todo', description: 'Requires `todos.manage`, `shopping.view` and access to both. Attaching shares nothing. A list that is unknown, foreign or in the trash gives the same 422. Replacing an attachment the caller cannot see is allowed to the todo owner only (403).')]
    #[OA\Response(response: 200, description: 'The todo.', content: new OA\JsonContent(ref: new Model(type: TodoView::class)))]
    #[ProblemResponse(400)]
    #[ProblemResponse(404)]
    #[ProblemResponse(422)]
    public function attachShoppingList(TodoItem $item, #[MapRequestPayload] TodoShoppingListInput $input): JsonResponse
    {
        $this->todoService->assertAccessible($item, $this->getOwnerId());
        $this->todoLinks->attachShoppingList($item, (int) $input->shoppingListId, $this->getOwnerId(), $this->getPermissions());

        return $this->json($this->view($item));
    }

    #[Route('/{id:item}/shopping-list', name: 'detach_shopping_list', methods: ['DELETE'])]
    #[OA\Delete(summary: 'Detach the shopping list from a todo', description: 'Requires `todos.manage` and access. The todo owner, or a user who can see the attached list. The list itself is not changed.')]
    #[OA\Response(response: 200, description: 'The todo.', content: new OA\JsonContent(ref: new Model(type: TodoView::class)))]
    #[ProblemResponse(404)]
    public function detachShoppingList(TodoItem $item): JsonResponse
    {
        $this->todoService->assertAccessible($item, $this->getOwnerId());
        $this->todoLinks->detachShoppingList($item, $this->getOwnerId(), $this->getPermissions());

        return $this->json($this->view($item));
    }

    #[Route('/{id:item}/checklist-run', name: 'attach_checklist_run', methods: ['PUT'])]
    #[OA\Put(summary: 'Attach a checklist run to a todo', description: 'Requires `todos.manage`, `checklists.view` and access to both. Attaching shares nothing. A run that is unknown, foreign or in the trash gives the same 422. Replacing an attachment the caller cannot see is allowed to the todo owner only (403).')]
    #[OA\Response(response: 200, description: 'The todo.', content: new OA\JsonContent(ref: new Model(type: TodoView::class)))]
    #[ProblemResponse(400)]
    #[ProblemResponse(404)]
    #[ProblemResponse(422)]
    public function attachChecklistRun(TodoItem $item, #[MapRequestPayload] TodoChecklistRunInput $input): JsonResponse
    {
        $this->todoService->assertAccessible($item, $this->getOwnerId());
        $this->todoLinks->attachChecklistRun($item, strtolower((string) $input->checklistRunId), $this->getOwnerId(), $this->getPermissions());

        return $this->json($this->view($item));
    }

    #[Route('/{id:item}/checklist-run', name: 'detach_checklist_run', methods: ['DELETE'])]
    #[OA\Delete(summary: 'Detach the checklist run from a todo', description: 'Requires `todos.manage` and access. The todo owner, or a user who can see the attached run. The run itself is not changed.')]
    #[OA\Response(response: 200, description: 'The todo.', content: new OA\JsonContent(ref: new Model(type: TodoView::class)))]
    #[ProblemResponse(404)]
    public function detachChecklistRun(TodoItem $item): JsonResponse
    {
        $this->todoService->assertAccessible($item, $this->getOwnerId());
        $this->todoLinks->detachChecklistRun($item, $this->getOwnerId(), $this->getPermissions());

        return $this->json($this->view($item));
    }

    /** K6: restores an item from the owner's trash; 404 when it is not in the trash. */
    #[Route('/{id}/restore', name: 'restore', requirements: ['id' => '\d+'], methods: ['POST'])]
    #[OA\Post(summary: 'Restore a todo from the trash (K6)', description: 'Owner only; 404 when the todo is not in the trash.')]
    #[OA\Response(response: 200, description: 'Restored.', content: new OA\JsonContent(ref: new Model(type: TodoView::class)))]
    #[ProblemResponse(404)]
    public function restore(int $id): JsonResponse
    {
        return $this->json($this->view($this->todoService->restore($id, $this->getOwnerId())));
    }

    /**
     * @param array<TodoItem> $items
     * @return \Closure(TodoItem): array<string, mixed>
     */
    private function serializer(array $items): \Closure
    {
        $visible = $this->todoLinks->visible($items, $this->getOwnerId(), $this->getPermissions());

        return fn (TodoItem $item): array => $this->todoService->serialize($item, $visible);
    }

    /** @return array<string, mixed> */
    private function view(TodoItem $item): array
    {
        return $this->serializer([$item])($item);
    }

    /** @return list<string> */
    private function getPermissions(): array
    {
        /** @var JwtUser $user */
        $user = $this->getUser();

        return array_values($user->getPermissions());
    }

    private function getOwnerId(): string
    {
        /** @var JwtUser $user */
        $user = $this->getUser();

        return $user->getUserId();
    }
}
