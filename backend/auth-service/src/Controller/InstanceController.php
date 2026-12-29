<?php

declare(strict_types=1);

namespace App\Controller;

use App\Dto\View\InstanceView;
use App\Service\InstanceService;
use MyDashboard\Shared\OpenApi\ProblemResponse;
use Nelmio\ApiDocBundle\Attribute\Model;
use Nelmio\ApiDocBundle\Attribute\Security;
use OpenApi\Attributes as OA;
use Symfony\Bundle\FrameworkBundle\Controller\AbstractController;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\Routing\Attribute\Route;

#[Route('/auth', name: 'auth_')]
#[OA\Tag(name: 'Instances')]
class InstanceController extends AbstractController
{
    public function __construct(private readonly InstanceService $instanceService)
    {
    }

    #[Route('/instances/resolve', name: 'instance_resolve', methods: ['GET'])]
    #[Security(name: null)]
    #[OA\Get(summary: 'Resolve an instance by subdomain (public)')]
    #[OA\Parameter(name: 'subdomain', in: 'query', required: true, schema: new OA\Schema(type: 'string'))]
    #[OA\Response(response: 200, description: 'Instance.', content: new OA\JsonContent(ref: new Model(type: InstanceView::class)))]
    #[ProblemResponse(400)]
    #[ProblemResponse(404)]
    public function resolve(Request $request): JsonResponse
    {
        return $this->json($this->instanceService->resolve(trim((string) $request->query->get('subdomain', ''))));
    }

    #[Route('/my-instances', name: 'my_instances', methods: ['GET'])]
    #[OA\Get(summary: 'Instances of the current user')]
    #[OA\Response(response: 200, description: 'Instances.', content: new OA\JsonContent(type: 'array', items: new OA\Items(ref: new Model(type: InstanceView::class))))]
    #[ProblemResponse(401)]
    public function myInstances(): JsonResponse
    {
        $user = $this->getUser();
        if ($user === null) {
            throw $this->createAccessDeniedException();
        }

        return $this->json($this->instanceService->getInstancesForEmail($user->getUserIdentifier()));
    }
}
