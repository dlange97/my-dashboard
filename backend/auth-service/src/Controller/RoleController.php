<?php

declare(strict_types=1);

namespace App\Controller;

use App\Dto\Input\RoleInput;
use App\Dto\View\RoleView;
use App\Entity\User;
use App\Service\PermissionGuard;
use App\Service\RoleManagementService;
use MyDashboard\Shared\OpenApi\ProblemResponse;
use Nelmio\ApiDocBundle\Attribute\Model;
use OpenApi\Attributes as OA;
use Symfony\Bundle\FrameworkBundle\Controller\AbstractController;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Attribute\MapRequestPayload;
use Symfony\Component\Routing\Attribute\Route;

#[Route('/auth/roles', name: 'auth_roles_')]
#[OA\Tag(name: 'Roles')]
#[ProblemResponse(401)]
#[ProblemResponse(403)]
class RoleController extends AbstractController
{
    public function __construct(
        private readonly PermissionGuard $permissionGuard,
        private readonly RoleManagementService $roleManagementService,
    ) {
    }

    #[Route('', name: 'list', methods: ['GET'])]
    #[OA\Get(summary: 'Role definitions', description: 'Requires `settings.view`.')]
    #[OA\Response(response: 200, description: 'Roles.', content: new OA\JsonContent(type: 'array', items: new OA\Items(ref: new Model(type: RoleView::class))))]
    public function listRoles(): JsonResponse
    {
        $this->ensure('settings.view');

        return $this->json($this->roleManagementService->listRoles());
    }

    #[Route('', name: 'create', methods: ['POST'])]
    #[OA\Post(summary: 'Create a role', description: 'Requires `platform.manage` (global resource, SEC-02).')]
    #[OA\Response(response: 201, description: 'Created.', content: new OA\JsonContent(ref: new Model(type: RoleView::class)))]
    #[ProblemResponse(400)]
    #[ProblemResponse(409)]
    #[ProblemResponse(422)]
    public function create(#[MapRequestPayload] RoleInput $input = new RoleInput()): JsonResponse
    {
        $this->ensurePlatform();

        return $this->json($this->roleManagementService->createRole($input->toArray()), Response::HTTP_CREATED);
    }

    #[Route('/{id}', name: 'update', methods: ['PUT'], requirements: ['id' => '\d+'])]
    #[OA\Put(summary: 'Update a role (only sent fields)', description: 'Requires `platform.manage` (global resource, SEC-02). System roles keep their slug and permissions.')]
    #[OA\Response(response: 200, description: 'Updated.', content: new OA\JsonContent(ref: new Model(type: RoleView::class)))]
    #[ProblemResponse(400)]
    #[ProblemResponse(404)]
    #[ProblemResponse(409)]
    #[ProblemResponse(422)]
    public function update(int $id, #[MapRequestPayload] RoleInput $input = new RoleInput()): JsonResponse
    {
        $this->ensurePlatform();

        return $this->json($this->roleManagementService->updateRole($id, $input->toArray()));
    }

    #[Route('/{id}', name: 'delete', methods: ['DELETE'], requirements: ['id' => '\d+'])]
    #[OA\Delete(summary: 'Delete a role', description: 'Requires `platform.manage` (global resource, SEC-02). System roles and roles assigned to users cannot be deleted (409).')]
    #[OA\Response(response: 204, description: 'Deleted.')]
    #[ProblemResponse(404)]
    #[ProblemResponse(409)]
    public function delete(int $id): JsonResponse
    {
        $this->ensurePlatform();

        $this->roleManagementService->deleteRole($id);

        return $this->json(null, Response::HTTP_NO_CONTENT);
    }

    private function ensurePlatform(): void
    {
        /** @var User $user */
        $user = $this->getUser();
        $this->permissionGuard->ensurePlatform($user);
    }

    private function ensure(string $permission): void
    {
        /** @var User $user */
        $user = $this->getUser();
        $this->permissionGuard->ensure($user, $permission);
    }
}
