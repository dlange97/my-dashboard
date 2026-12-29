<?php

declare(strict_types=1);

namespace App\Controller;

use App\Dto\Input\JwtSessionSettingInput;
use App\Dto\View\JwtSessionSettingView;
use App\Entity\User;
use App\Service\JwtSessionSettingService;
use App\Service\PermissionGuard;
use MyDashboard\Shared\OpenApi\ProblemResponse;
use Nelmio\ApiDocBundle\Attribute\Model;
use OpenApi\Attributes as OA;
use Symfony\Bundle\FrameworkBundle\Controller\AbstractController;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Attribute\MapRequestPayload;
use Symfony\Component\Routing\Attribute\Route;

#[Route('/auth/settings/jwt-session', name: 'auth_jwt_session_')]
#[OA\Tag(name: 'Session settings')]
#[ProblemResponse(401)]
#[ProblemResponse(403)]
class JwtSessionSettingController extends AbstractController
{
    public function __construct(
        private readonly JwtSessionSettingService $settingService,
        private readonly PermissionGuard $permissionGuard,
    ) {
    }

    #[Route('', name: 'index', methods: ['GET'])]
    #[OA\Get(summary: 'Session lifetime settings', description: 'Administrators only (ROLE_ADMIN).')]
    #[OA\Response(response: 200, description: 'Settings.', content: new OA\JsonContent(type: 'array', items: new OA\Items(ref: new Model(type: JwtSessionSettingView::class))))]
    public function index(): JsonResponse
    {
        $this->ensureAdmin();

        return $this->json($this->settingService->list());
    }

    #[Route('/{id}', name: 'show', methods: ['GET'], requirements: ['id' => '\d+'])]
    #[OA\Get(summary: 'One session lifetime setting', description: 'Administrators only (ROLE_ADMIN).')]
    #[OA\Response(response: 200, description: 'Setting.', content: new OA\JsonContent(ref: new Model(type: JwtSessionSettingView::class)))]
    #[ProblemResponse(404)]
    public function show(int $id): JsonResponse
    {
        $this->ensureAdmin();

        return $this->json($this->settingService->findOrFail($id));
    }

    #[Route('', name: 'create', methods: ['POST'])]
    #[OA\Post(summary: 'Create or replace the session lifetime setting', description: 'Requires `platform.manage` (global resource, SEC-02). `ttlSeconds` or `ttlDays` is required. 201 when created, 200 when the existing setting was replaced.')]
    #[OA\Response(response: 201, description: 'Created.', content: new OA\JsonContent(ref: new Model(type: JwtSessionSettingView::class)))]
    #[OA\Response(response: 200, description: 'Replaced.', content: new OA\JsonContent(ref: new Model(type: JwtSessionSettingView::class)))]
    #[ProblemResponse(400)]
    #[ProblemResponse(422)]
    public function create(#[MapRequestPayload] JwtSessionSettingInput $input = new JwtSessionSettingInput()): JsonResponse
    {
        $this->ensurePlatform();

        $result = $this->settingService->createOrReplace($input->toArray());

        return $this->json($result['data'], $result['isNew'] ? Response::HTTP_CREATED : Response::HTTP_OK);
    }

    #[Route('/{id}', name: 'update', methods: ['PUT', 'PATCH'], requirements: ['id' => '\d+'])]
    #[OA\Put(summary: 'Update a session lifetime setting (only sent fields)', description: 'Requires `platform.manage` (global resource, SEC-02).')]
    #[OA\Patch(summary: 'Update a session lifetime setting (only sent fields)', description: 'Requires `platform.manage` (global resource, SEC-02).')]
    #[OA\Response(response: 200, description: 'Updated.', content: new OA\JsonContent(ref: new Model(type: JwtSessionSettingView::class)))]
    #[ProblemResponse(400)]
    #[ProblemResponse(404)]
    #[ProblemResponse(422)]
    public function update(int $id, #[MapRequestPayload] JwtSessionSettingInput $input = new JwtSessionSettingInput()): JsonResponse
    {
        $this->ensurePlatform();

        return $this->json($this->settingService->update($id, $input->toArray()));
    }

    #[Route('/{id}', name: 'delete', methods: ['DELETE'], requirements: ['id' => '\d+'])]
    #[OA\Delete(summary: 'Delete a session lifetime setting', description: 'Requires `platform.manage` (global resource, SEC-02); the last setting cannot be deleted.')]
    #[OA\Response(response: 204, description: 'Deleted.')]
    #[ProblemResponse(404)]
    #[ProblemResponse(409)]
    public function delete(int $id): JsonResponse
    {
        $this->ensurePlatform();

        $this->settingService->delete($id);

        return $this->json(null, Response::HTTP_NO_CONTENT);
    }

    private function ensurePlatform(): void
    {
        /** @var User $user */
        $user = $this->getUser();
        $this->permissionGuard->ensurePlatform($user);
    }

    private function ensureAdmin(): void
    {
        /** @var User $user */
        $user = $this->getUser();
        $this->permissionGuard->ensureAdmin($user);
    }
}
