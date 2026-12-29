<?php

declare(strict_types=1);

namespace App\Controller;

use App\Dto\Input\RouteCreateInput;
use App\Dto\Input\RouteUpdateInput;
use App\Dto\View\RouteView;
use App\Entity\Route as RouteEntity;
use App\Service\RouteService;
use MyDashboard\Shared\Http\PageRequest;
use MyDashboard\Shared\OpenApi\InstanceHeader;
use MyDashboard\Shared\OpenApi\ListResponse;
use MyDashboard\Shared\OpenApi\PageQuery;
use MyDashboard\Shared\OpenApi\PerPageQuery;
use MyDashboard\Shared\OpenApi\ProblemResponse;
use Nelmio\ApiDocBundle\Attribute\Model;
use OpenApi\Attributes as OA;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Attribute\MapRequestPayload;
use Symfony\Component\Routing\Attribute\Route;

#[Route('/events/routes', name: 'events_routes_')]
#[OA\Tag(name: 'Routes')]
#[InstanceHeader]
#[ProblemResponse(401)]
#[ProblemResponse(403)]
final class RouteController extends AbstractAppController
{
    public function __construct(private readonly RouteService $routeService)
    {
    }

    #[Route('', name: 'index', methods: ['GET'])]
    #[OA\Get(summary: 'Routes of the user')]
    #[PageQuery]
    #[PerPageQuery]
    #[ListResponse(RouteView::class, 'Routes.')]
    public function index(Request $request): JsonResponse
    {
        return $this->json(PageRequest::listOrPage($request, $this->routeService->findAllByOwner($this->getOwnerId())));
    }

    #[Route('/event/{eventId}', name: 'by_event', methods: ['GET'])]
    #[OA\Get(summary: 'Routes of the user linked to an event')]
    #[PageQuery]
    #[PerPageQuery]
    #[ListResponse(RouteView::class, 'Routes linked to the event.')]
    public function byEvent(int $eventId, Request $request): JsonResponse
    {
        return $this->json(PageRequest::listOrPage($request, $this->routeService->findByEvent($this->getOwnerId(), $eventId)));
    }

    #[Route('', name: 'create', methods: ['POST'])]
    #[OA\Post(summary: 'Create a route')]
    #[OA\Response(response: 201, description: 'Created.', content: new OA\JsonContent(ref: new Model(type: RouteView::class)))]
    #[ProblemResponse(400)]
    #[ProblemResponse(422)]
    public function create(#[MapRequestPayload] RouteCreateInput $input): JsonResponse
    {
        return $this->json($this->routeService->create($this->getOwnerId(), $input->toArray()), Response::HTTP_CREATED);
    }

    #[Route('/{id:entity}', name: 'update', methods: ['PUT'])]
    #[OA\Put(summary: 'Update a route (only sent fields)', description: 'Owner only.')]
    #[OA\Response(response: 200, description: 'Updated.', content: new OA\JsonContent(ref: new Model(type: RouteView::class)))]
    #[ProblemResponse(400)]
    #[ProblemResponse(404)]
    #[ProblemResponse(422)]
    public function update(RouteEntity $entity, #[MapRequestPayload] RouteUpdateInput $input = new RouteUpdateInput()): JsonResponse
    {
        $this->routeService->assertOwner($entity, $this->getOwnerId());

        return $this->json($this->routeService->update($entity, $input->toArray()));
    }

    #[Route('/{id:entity}', name: 'delete', methods: ['DELETE'])]
    #[OA\Delete(summary: 'Delete a route', description: 'Owner only.')]
    #[OA\Response(response: 204, description: 'Deleted.')]
    #[ProblemResponse(404)]
    public function delete(RouteEntity $entity): JsonResponse
    {
        $this->routeService->assertOwner($entity, $this->getOwnerId());
        $this->routeService->delete($entity);

        return $this->json(null, Response::HTTP_NO_CONTENT);
    }
}
