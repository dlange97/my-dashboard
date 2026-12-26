<?php

declare(strict_types=1);

namespace App\Controller;

use App\Dto\Input\MapPointCreateInput;
use App\Dto\Input\MapPointUpdateInput;
use App\Dto\View\MapPointView;
use App\Entity\MapPoint;
use App\Service\MapPointService;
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

#[Route('/events/points', name: 'events_points_')]
#[OA\Tag(name: 'Map points')]
#[InstanceHeader]
#[ProblemResponse(401)]
#[ProblemResponse(403)]
final class MapPointController extends AbstractAppController
{
    public function __construct(private readonly MapPointService $mapPointService)
    {
    }

    #[Route('', name: 'index', methods: ['GET'])]
    #[OA\Get(summary: 'Map points of the user')]
    #[PageQuery]
    #[PerPageQuery]
    #[ListResponse(MapPointView::class, 'Map points.')]
    public function index(Request $request): JsonResponse
    {
        return $this->json(PageRequest::listOrPage($request, $this->mapPointService->findAllByOwner($this->getOwnerId())));
    }

    #[Route('', name: 'create', methods: ['POST'])]
    #[OA\Post(summary: 'Create a map point')]
    #[OA\Response(response: 201, description: 'Created.', content: new OA\JsonContent(ref: new Model(type: MapPointView::class)))]
    #[ProblemResponse(400)]
    #[ProblemResponse(422)]
    public function create(#[MapRequestPayload] MapPointCreateInput $input): JsonResponse
    {
        return $this->json($this->mapPointService->create($this->getOwnerId(), $input->toArray()), Response::HTTP_CREATED);
    }

    #[Route('/{id:point}', name: 'update', methods: ['PUT', 'PATCH'])]
    #[OA\Put(summary: 'Update a map point (only sent fields)', description: 'Owner only.')]
    #[OA\Patch(summary: 'Update a map point (only sent fields)', description: 'Owner only.')]
    #[OA\Response(response: 200, description: 'Updated.', content: new OA\JsonContent(ref: new Model(type: MapPointView::class)))]
    #[ProblemResponse(400)]
    #[ProblemResponse(404)]
    #[ProblemResponse(422)]
    public function update(MapPoint $point, #[MapRequestPayload] MapPointUpdateInput $input = new MapPointUpdateInput()): JsonResponse
    {
        $this->mapPointService->assertOwner($point, $this->getOwnerId());

        return $this->json($this->mapPointService->update($point, $input->toArray()));
    }

    #[Route('/{id:point}', name: 'delete', methods: ['DELETE'])]
    #[OA\Delete(summary: 'Delete a map point', description: 'Owner only.')]
    #[OA\Response(response: 204, description: 'Deleted.')]
    #[ProblemResponse(404)]
    public function delete(MapPoint $point): JsonResponse
    {
        $this->mapPointService->assertOwner($point, $this->getOwnerId());
        $this->mapPointService->delete($point);

        return $this->json(null, Response::HTTP_NO_CONTENT);
    }
}
