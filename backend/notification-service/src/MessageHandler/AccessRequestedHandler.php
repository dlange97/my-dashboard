<?php

declare(strict_types=1);

namespace App\MessageHandler;

use App\Messaging\IdempotentMessageProcessor;
use App\Service\NotificationService;
use MyDashboard\Shared\Message\AccessRequested;
use MyDashboard\Shared\Message\RequestAccessNotificationMessage;
use Symfony\Component\Messenger\Attribute\AsMessageHandler;
use Symfony\Component\Messenger\Exception\UnrecoverableMessageHandlingException;

final readonly class AccessRequestedHandler
{
    public function __construct(
        private NotificationService $notificationService,
        private IdempotentMessageProcessor $processor,
    ) {
    }

    #[AsMessageHandler]
    public function onAccessRequested(AccessRequested $event): void
    {
        if (trim($event->requester['email']) === '' || $event->recipients === []) {
            throw new UnrecoverableMessageHandlingException('AccessRequested without requester e-mail or recipients.');
        }

        $this->processor->process($event, function () use ($event): void {
            $this->notificationService->createRequestAccessNotifications($event->recipients, $event->requester);
        });
    }

    /**
     * Legacy message queued by an auth-service older than W3 (no messageId, no instance):
     * handled once, without the idempotency guarantee.
     *
     * @deprecated remove together with RequestAccessNotificationMessage
     */
    #[AsMessageHandler]
    public function onLegacyRequestAccess(RequestAccessNotificationMessage $message): void
    {
        $this->notificationService->createRequestAccessNotifications(
            $message->getRecipients(),
            $message->getRequester(),
        );
    }
}
