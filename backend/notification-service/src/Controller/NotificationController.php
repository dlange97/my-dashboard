<?php

declare(strict_types=1);

namespace App\Controller;

use App\Dto\Input\InboxCreateInput;
use App\Dto\Input\InboxUpdateInput;
use App\Dto\Input\TemplateUpdateInput;
use App\Dto\View\InboxNotificationView;
use App\Dto\View\TemplateView;
use App\Entity\InboxNotification;
use App\EventListener\InstanceRequestListener;
use App\Live\InboxLiveListener;
use App\Service\NotificationService;
use MyDashboard\Shared\OpenApi\InstanceHeader;
use MyDashboard\Shared\OpenApi\ProblemResponse;
use MyDashboard\Shared\Security\JwtUser;
use Nelmio\ApiDocBundle\Attribute\Model;
use OpenApi\Attributes as OA;
use Symfony\Bundle\FrameworkBundle\Controller\AbstractController;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\RequestStack;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Attribute\MapRequestPayload;
use Symfony\Component\Routing\Attribute\Route;

#[Route('/notification', name: 'notification_')]
#[InstanceHeader]
#[ProblemResponse(401)]
#[ProblemResponse(403)]
class NotificationController extends AbstractController
{
    public function __construct(
        private readonly NotificationService $notificationService,
        private readonly InboxLiveListener $inboxLive,
        private readonly RequestStack $requestStack,
    ) {
    }

    #[Route('/inbox', name: 'inbox', methods: ['GET'])]
    #[OA\Get(summary: 'Inbox of the current user', description: 'Newest first, at most `limit` items, plus the unread counter.', tags: ['Inbox'])]
    #[OA\Parameter(name: 'limit', in: 'query', required: false, schema: new OA\Schema(type: 'integer', default: 50, maximum: 100, minimum: 1))]
    #[OA\Response(response: 200, description: 'Inbox.', content: new OA\JsonContent(
        required: ['items', 'unreadCount'],
        properties: [
            new OA\Property(property: 'items', type: 'array', items: new OA\Items(ref: new Model(type: InboxNotificationView::class))),
            new OA\Property(property: 'unreadCount', type: 'integer'),
        ],
    ))]
    public function inbox(Request $request): JsonResponse
    {
        $limit = max(1, min(100, (int) $request->query->get('limit', 50)));
        $ownerId = $this->getOwnerId();

        return $this->json([
            'items' => $this->notificationService->getInboxForUser($ownerId, $limit),
            'unreadCount' => $this->notificationService->countUnreadForUser($ownerId),
        ]);
    }

    #[Route('/inbox/{id:notification}/read', name: 'mark_read', methods: ['PATCH'])]
    #[OA\Patch(summary: 'Mark a notification as read', description: 'Recipient only.', tags: ['Inbox'])]
    #[OA\Response(response: 200, description: 'Updated.', content: new OA\JsonContent(ref: new Model(type: InboxNotificationView::class)))]
    #[ProblemResponse(404)]
    public function markRead(InboxNotification $notification): JsonResponse
    {
        $this->assertRecipient($notification);
        $saved = $this->notificationService->markAsRead($notification);

        return $this->json($this->notificationService->serializeInbox($saved));
    }

    #[Route('/inbox', name: 'inbox_clear', methods: ['DELETE'])]
    #[OA\Delete(summary: 'Clear the inbox of the current user', tags: ['Inbox'])]
    #[OA\Response(response: 204, description: 'Cleared.')]
    public function clearInbox(): JsonResponse
    {
        $this->notificationService->clearInboxForUser($this->getOwnerId());
        // L2 (E8): a DQL bulk delete bypasses the unit of work, so the live event is sent explicitly.
        $instanceId = $this->requestStack->getCurrentRequest()?->attributes->get(InstanceRequestListener::ATTRIBUTE);
        $this->inboxLive->changed($this->getOwnerId(), is_string($instanceId) ? $instanceId : null);

        return $this->json(null, Response::HTTP_NO_CONTENT);
    }

    #[Route('/settings/template/request-access', name: 'request_access_template_get', methods: ['GET'])]
    #[OA\Get(summary: 'The request-access template (legacy path)', description: 'Requires `settings.view`. Same as GET /notification/settings/templates/request-access.', tags: ['Templates'])]
    #[OA\Response(response: 200, description: 'Template.', content: new OA\JsonContent(ref: new Model(type: TemplateView::class)))]
    public function getRequestAccessTemplate(): JsonResponse
    {
        $template = $this->notificationService->getOrCreateRequestAccessTemplate();

        return $this->json($this->notificationService->serializeTemplate($template));
    }

    #[Route('/settings/templates', name: 'templates_list', methods: ['GET'])]
    #[OA\Get(summary: 'All notification templates', description: 'Requires `settings.view`. Templates are global (system catalogue).', tags: ['Templates'])]
    #[OA\Response(response: 200, description: 'Templates.', content: new OA\JsonContent(
        required: ['items'],
        properties: [new OA\Property(property: 'items', type: 'array', items: new OA\Items(ref: new Model(type: TemplateView::class)))],
    ))]
    public function listTemplates(): JsonResponse
    {
        return $this->json([
            'items' => $this->notificationService->getAllTemplates(),
        ]);
    }

    #[Route('/settings/templates/{templateKey}', name: 'template_get', methods: ['GET'])]
    #[OA\Get(summary: 'One notification template', description: 'Requires `settings.view`.', tags: ['Templates'])]
    #[OA\Response(response: 200, description: 'Template.', content: new OA\JsonContent(ref: new Model(type: TemplateView::class)))]
    #[ProblemResponse(404, 'Unknown template key.')]
    public function getTemplate(string $templateKey): JsonResponse
    {
        $template = $this->notificationService->getTemplate($templateKey);

        return $this->json($this->notificationService->serializeTemplate($template));
    }

    #[Route('/settings/template/request-access', name: 'request_access_template_update', methods: ['PUT'])]
    #[OA\Put(summary: 'Update the request-access template (legacy path)', description: 'Requires `platform.manage` (global resource, SEC-02).', tags: ['Templates'])]
    #[OA\Response(response: 200, description: 'Updated.', content: new OA\JsonContent(ref: new Model(type: TemplateView::class)))]
    #[ProblemResponse(400)]
    #[ProblemResponse(422)]
    public function updateRequestAccessTemplate(#[MapRequestPayload] TemplateUpdateInput $input = new TemplateUpdateInput()): JsonResponse
    {
        $template = $this->notificationService->updateRequestAccessTemplate($input->toArray());

        return $this->json($this->notificationService->serializeTemplate($template));
    }

    #[Route('/settings/templates/{templateKey}', name: 'template_update', methods: ['PUT'])]
    #[OA\Put(summary: 'Update a notification template (only sent fields)', description: 'Requires `platform.manage` (global resource, SEC-02).', tags: ['Templates'])]
    #[OA\Response(response: 200, description: 'Updated.', content: new OA\JsonContent(ref: new Model(type: TemplateView::class)))]
    #[ProblemResponse(400)]
    #[ProblemResponse(404, 'Unknown template key.')]
    #[ProblemResponse(422)]
    public function updateTemplate(string $templateKey, #[MapRequestPayload] TemplateUpdateInput $input = new TemplateUpdateInput()): JsonResponse
    {
        $template = $this->notificationService->updateTemplate($templateKey, $input->toArray());

        return $this->json($this->notificationService->serializeTemplate($template));
    }

    #[Route('/inbox', name: 'inbox_create', methods: ['POST'])]
    #[OA\Post(summary: 'Create a notification for the current user', description: 'Diagnostics/testing; absent fields get defaults.', tags: ['Inbox'])]
    #[OA\Response(response: 201, description: 'Created.', content: new OA\JsonContent(ref: new Model(type: InboxNotificationView::class)))]
    #[ProblemResponse(400)]
    #[ProblemResponse(422)]
    public function createInboxNotification(#[MapRequestPayload] InboxCreateInput $input = new InboxCreateInput()): JsonResponse
    {
        $data = $input->toArray();
        $notification = $this->notificationService->createInboxNotification([
            'recipientUserId' => $this->getOwnerId(),
            'recipientEmail' => $data['recipientEmail'] ?? 'user@example.com',
            'type' => $data['type'] ?? 'request-access',
            'title' => $data['title'] ?? 'Request access',
            'body' => $data['body'] ?? 'User requested access.',
            'payload' => $data['payload'] ?? null,
        ]);

        return $this->json($this->notificationService->serializeInbox($notification), Response::HTTP_CREATED);
    }

    #[Route('/inbox/{id:notification}', name: 'inbox_update', methods: ['PUT'])]
    #[OA\Put(summary: 'Update a notification of the current user', description: 'Recipient only; null/absent fields stay.', tags: ['Inbox'])]
    #[OA\Response(response: 200, description: 'Updated.', content: new OA\JsonContent(ref: new Model(type: InboxNotificationView::class)))]
    #[ProblemResponse(400)]
    #[ProblemResponse(404)]
    #[ProblemResponse(422)]
    public function updateInboxNotification(InboxNotification $notification, #[MapRequestPayload] InboxUpdateInput $input = new InboxUpdateInput()): JsonResponse
    {
        $this->assertRecipient($notification);
        $updated = $this->notificationService->updateInboxNotification($notification, $input->toArray());

        return $this->json($this->notificationService->serializeInbox($updated));
    }

    #[Route('/inbox/{id:notification}', name: 'inbox_delete', methods: ['DELETE'])]
    #[OA\Delete(summary: 'Delete a notification of the current user', description: 'Recipient only.', tags: ['Inbox'])]
    #[OA\Response(response: 204, description: 'Deleted.')]
    #[ProblemResponse(404)]
    public function deleteInboxNotification(InboxNotification $notification): JsonResponse
    {
        $this->assertRecipient($notification);
        $this->notificationService->deleteInboxNotification($notification);

        return $this->json(null, Response::HTTP_NO_CONTENT);
    }

    private function assertRecipient(InboxNotification $notification): void
    {
        if ($notification->getRecipientUserId() !== $this->getOwnerId()) {
            throw $this->createAccessDeniedException('You do not own this notification.');
        }
    }

    private function getOwnerId(): string
    {
        /** @var JwtUser $user */
        $user = $this->getUser();

        return $user->getUserId();
    }
}
