<?php

declare(strict_types=1);

namespace App\Service;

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

    public function sendUserInvitation(UserInvited $event): bool
    {
        return $this->publish($event);
    }

    private function publish(UserInvited $event): bool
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
