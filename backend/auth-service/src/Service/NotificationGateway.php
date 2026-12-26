<?php

declare(strict_types=1);

namespace App\Service;

use MyDashboard\Shared\Message\AccessRequested;
use MyDashboard\Shared\Message\UserInvited;
use Psr\Log\LoggerInterface;
use Symfony\Component\Messenger\MessageBusInterface;

/**
 * Publishes integration events (contract K5) to notification-service over Messenger (AMQP).
 */
class NotificationGateway
{
    public function __construct(
        private readonly MessageBusInterface $messageBus,
        private readonly LoggerInterface $logger,
    ) {
    }

    /**
     * @param array{email: string, firstName: string, lastName: string, message: string} $requester
     * @param list<array{id: string, email: string, instanceId: string|null}> $recipients
     */
    public function sendRequestAccess(array $requester, array $recipients): bool
    {
        if (count($recipients) === 0) {
            return true;
        }

        return $this->publish(new AccessRequested($requester, $recipients));
    }

    public function sendUserInvitation(UserInvited $event): bool
    {
        return $this->publish($event);
    }

    private function publish(AccessRequested|UserInvited $event): bool
    {
        try {
            $this->messageBus->dispatch($event);
        } catch (\Throwable $e) {
            $this->logger->error('Failed to publish integration event.', [
                'event' => $event::class,
                'messageId' => $event->getMessageId(),
                'exception' => $e::class,
            ]);

            return false;
        }

        return true;
    }
}
