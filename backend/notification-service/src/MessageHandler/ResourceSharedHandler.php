<?php

declare(strict_types=1);

namespace App\MessageHandler;

use App\Messaging\IdempotentMessageProcessor;
use App\Service\NotificationService;
use MyDashboard\Shared\Message\ResourceShared;
use Symfony\Component\Messenger\Attribute\AsMessageHandler;
use Symfony\Component\Messenger\Exception\UnrecoverableMessageHandlingException;

#[AsMessageHandler]
final readonly class ResourceSharedHandler
{
    public function __construct(
        private NotificationService $notificationService,
        private IdempotentMessageProcessor $processor,
    ) {
    }

    public function __invoke(ResourceShared $event): void
    {
        if (
            $this->notificationService->getResourceSharedTemplateKeyForType($event->resourceType) === null
            || trim($event->recipientUserId) === ''
        ) {
            throw new UnrecoverableMessageHandlingException(sprintf(
                'ResourceShared %s: unsupported resource type or missing recipient.',
                $event->messageId,
            ));
        }

        $this->processor->process($event, function () use ($event): void {
            $this->notificationService->createResourceSharedNotification([
                'resourceType' => $event->resourceType,
                'resourceId' => $event->resourceId,
                'resourceName' => $event->resourceName,
                'recipientUserId' => $event->recipientUserId,
                'sharedBy' => ['userId' => $event->sharedByUserId],
            ], $event->instanceId);
        });
    }
}
