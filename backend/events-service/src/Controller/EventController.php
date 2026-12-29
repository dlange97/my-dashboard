<?php

declare(strict_types=1);

namespace App\Controller;

use App\Dto\Input\EventCreateInput;
use App\Dto\Input\EventUpdateInput;
use App\Dto\Input\ShareInput;
use App\Dto\View\EventView;
use App\Entity\Event;
use App\Service\EventService;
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

#[Route('/events', name: 'events_')]
#[OA\Tag(name: 'Events')]
#[InstanceHeader]
#[ProblemResponse(401)]
#[ProblemResponse(403)]
final class EventController extends AbstractAppController
{
    public function __construct(
        private readonly EventService $eventService,
    ) {
    }

    #[Route('', name: 'index', methods: ['GET'])]
    #[OA\Get(summary: 'Events owned by or shared with the user', description: '`?trash=1` lists the trash (K6), always paginated.')]
    #[OA\Parameter(name: 'trash', in: 'query', required: false, description: '1 = list the trash (envelope K3).', schema: new OA\Schema(type: 'boolean'))]
    #[PageQuery]
    #[PerPageQuery]
    #[ListResponse(EventView::class, 'Events.')]
    public function index(Request $request): JsonResponse
    {
        if ($request->query->getBoolean('trash')) {
            $page  = PageRequest::fromRequest($request);
            $trash = $this->eventService->findTrash($this->getOwnerId(), $page);

            return $this->json($page->envelope($trash['items'], $trash['total']));
        }

        return $this->json(PageRequest::listOrPage($request, $this->eventService->findAllByOwner($this->getOwnerId())));
    }

    #[Route('/upcoming', name: 'upcoming', methods: ['GET'])]
    #[OA\Get(summary: 'Upcoming events of the user')]
    #[PageQuery]
    #[PerPageQuery]
    #[ListResponse(EventView::class, 'Upcoming events, soonest first.')]
    public function upcoming(Request $request): JsonResponse
    {
        return $this->json(PageRequest::listOrPage($request, $this->eventService->findUpcoming($this->getOwnerId())));
    }

    #[Route('', name: 'create', methods: ['POST'])]
    #[OA\Post(summary: 'Create an event')]
    #[OA\Response(response: 201, description: 'Created.', content: new OA\JsonContent(ref: new Model(type: EventView::class)))]
    #[ProblemResponse(400)]
    #[ProblemResponse(422)]
    public function create(#[MapRequestPayload] EventCreateInput $input): JsonResponse
    {
        return $this->json($this->eventService->create($this->getOwnerId(), $input->toArray()), Response::HTTP_CREATED);
    }

    #[Route('/{id:event}', name: 'show', requirements: ['id' => '\\d+'], methods: ['GET'])]
    #[OA\Get(summary: 'One event', description: 'Owner or shared user.')]
    #[OA\Response(response: 200, description: 'The event.', content: new OA\JsonContent(ref: new Model(type: EventView::class)))]
    #[ProblemResponse(404)]
    public function show(Event $event): JsonResponse
    {
        $this->eventService->assertAccessible($event, $this->getOwnerId());

        return $this->json($this->eventService->serialize($event));
    }

    #[Route('/{id:event}', name: 'update', requirements: ['id' => '\\d+'], methods: ['PUT', 'PATCH'])]
    #[OA\Put(summary: 'Update an event (only sent fields)', description: 'Owner or shared user.')]
    #[OA\Patch(summary: 'Update an event (only sent fields)', description: 'Owner or shared user.')]
    #[OA\Response(response: 200, description: 'Updated.', content: new OA\JsonContent(ref: new Model(type: EventView::class)))]
    #[ProblemResponse(400)]
    #[ProblemResponse(404)]
    #[ProblemResponse(422)]
    public function update(Event $event, #[MapRequestPayload] EventUpdateInput $input = new EventUpdateInput()): JsonResponse
    {
        $this->eventService->assertAccessible($event, $this->getOwnerId());

        return $this->json($this->eventService->update($event, $input->toArray()));
    }

    #[Route('/{id:event}', name: 'delete', requirements: ['id' => '\\d+'], methods: ['DELETE'])]
    #[OA\Delete(summary: 'Move an event to the trash (K6)', description: 'Owner only. Restorable for 30 days.')]
    #[OA\Response(response: 204, description: 'Moved to the trash.')]
    #[ProblemResponse(404)]
    public function delete(Event $event): JsonResponse
    {
        $this->eventService->assertOwner($event, $this->getOwnerId());
        $this->eventService->delete($event);

        return $this->json(null, Response::HTTP_NO_CONTENT);
    }

    /** K6: restores an event from the owner's trash; 404 when it is not in the trash. */
    #[Route('/{id}/restore', name: 'restore', requirements: ['id' => '\\d+'], methods: ['POST'])]
    #[OA\Post(summary: 'Restore an event from the trash (K6)', description: 'Owner only; 404 when the event is not in the trash.')]
    #[OA\Response(response: 200, description: 'Restored.', content: new OA\JsonContent(ref: new Model(type: EventView::class)))]
    #[ProblemResponse(404)]
    public function restore(int $id): JsonResponse
    {
        return $this->json($this->eventService->restore($id, $this->getOwnerId()));
    }

    #[Route('/{id:event}/share', name: 'share', requirements: ['id' => '\\d+'], methods: ['POST'])]
    #[OA\Post(summary: 'Share an event with a user', description: 'Owner only. The recipient must be an active user of the same instance (checked in auth-service); unknown, inactive and other-instance users all get 422 `share_target_invalid`. Publishes `ResourceShared` (inbox notification) only for a new recipient; sharing again with the same user is a no-op (200).')]
    #[OA\Response(response: 200, description: 'Shared.', content: new OA\JsonContent(ref: new Model(type: EventView::class)))]
    #[ProblemResponse(400)]
    #[ProblemResponse(404)]
    #[ProblemResponse(422, 'Validation failed, or `code: share_target_invalid` (recipient is not an active user of this instance).')]
    #[ProblemResponse(503, 'The user directory (auth-service) is unavailable: `code: auth_unavailable`, nothing was shared.')]
    public function share(Event $event, #[MapRequestPayload] ShareInput $input): JsonResponse
    {
        $this->eventService->assertOwner($event, $this->getOwnerId());

        return $this->json($this->eventService->shareWithUser($event, trim((string) $input->userId)));
    }

    #[Route('/{id:event}/share/{userId}', name: 'unshare', requirements: ['id' => '\\d+'], methods: ['DELETE'])]
    #[OA\Delete(summary: 'Stop sharing an event with a user', description: 'Owner only.')]
    #[OA\Response(response: 200, description: 'Unshared.', content: new OA\JsonContent(ref: new Model(type: EventView::class)))]
    #[ProblemResponse(404)]
    public function unshare(Event $event, string $userId): JsonResponse
    {
        $this->eventService->assertOwner($event, $this->getOwnerId());

        return $this->json($this->eventService->unshareWithUser($event, $userId));
    }
}
