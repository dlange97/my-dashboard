<?php

declare(strict_types=1);

namespace App\Controller;

use App\Entity\User;
use App\Security\PermissionService;
use App\Service\AccessRequestService;
use MyDashboard\Shared\EventListener\InstanceRequestListener;
use MyDashboard\Shared\OpenApi\InstanceHeader;
use MyDashboard\Shared\OpenApi\ProblemResponse;
use OpenApi\Attributes as OA;
use Symfony\Bundle\FrameworkBundle\Controller\AbstractController;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Exception\AccessDeniedHttpException;
use Symfony\Component\Routing\Attribute\Route;

/** K9 / W4: administrators of an instance see how many access requests wait. */
#[Route('/auth/access-requests', name: 'auth_access_requests_')]
#[OA\Tag(name: 'Access requests')]
#[InstanceHeader]
#[ProblemResponse(401)]
#[ProblemResponse(403)]
class AccessRequestController extends AbstractController
{
    public function __construct(
        private readonly AccessRequestService $accessRequestService,
        private readonly PermissionService $permissionService,
    ) {
    }

    #[Route('/count', name: 'count', methods: ['GET'])]
    #[OA\Get(summary: 'Pending access requests of the instance (W4)', description: 'Requires `users.create` or `users.assign_roles`. Counts requests of the last 30 days (requests are kept 90 days).')]
    #[OA\Response(response: 200, description: 'Counter.', content: new OA\JsonContent(required: ['pending'], properties: [
        new OA\Property(property: 'pending', type: 'integer', example: 2),
    ]))]
    public function count(Request $request): JsonResponse
    {
        /** @var User $user */
        $user = $this->getUser();
        foreach (AccessRequestService::ADMIN_PERMISSIONS as $permission) {
            if ($this->permissionService->userHasPermission($user, $permission)) {
                $instanceId = (string) $request->attributes->get(InstanceRequestListener::ATTRIBUTE, '');

                return $this->json(['pending' => $this->accessRequestService->countPending($instanceId)]);
            }
        }

        throw new AccessDeniedHttpException(sprintf('Forbidden. Missing permission: %s', implode(' or ', AccessRequestService::ADMIN_PERMISSIONS)));
    }
}
