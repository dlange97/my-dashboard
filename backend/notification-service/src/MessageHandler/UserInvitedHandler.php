<?php

declare(strict_types=1);

namespace App\MessageHandler;

use App\Messaging\IdempotentMessageProcessor;
use App\Service\NotificationService;
use MyDashboard\Shared\Message\UserInvited;
use Symfony\Component\Messenger\Attribute\AsMessageHandler;
use Symfony\Component\Messenger\Exception\UnrecoverableMessageHandlingException;

#[AsMessageHandler]
final readonly class UserInvitedHandler
{
    public function __construct(
        private NotificationService $notificationService,
        private IdempotentMessageProcessor $processor,
    ) {
    }

    public function __invoke(UserInvited $event): void
    {
        if (trim($event->recipientUserId) === '' || trim($event->recipientEmail) === '') {
            throw new UnrecoverableMessageHandlingException(sprintf('UserInvited %s without recipient.', $event->messageId));
        }

        $this->processor->process($event, function () use ($event): void {
            $this->notificationService->createUserInvitedNotification([
                'recipientUserId' => $event->recipientUserId,
                'recipientEmail' => $event->recipientEmail,
                'invitedUserEmail' => $event->recipientEmail,
                'inviteReference' => $event->inviteReference,
                'inviteLink' => $event->inviteLink,
                'invitedBy' => $event->invitedBy,
            ], $event->instanceId);
        });
    }
}
