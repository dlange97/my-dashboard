<?php

declare(strict_types=1);

namespace App\Service;

use MyDashboard\Shared\Message\ResourceShared;
use Psr\Log\LoggerInterface;
use Symfony\Component\Messenger\MessageBusInterface;

/**
 * Publishes ResourceShared (contract K5) to notification-service over Messenger (AMQP).
 *
 * Best effort: sharing must not fail when the broker is unavailable, so a publishing error is
 * logged and reported as `false`.
 */
class NotificationGateway
{
    public function __construct(
        private readonly MessageBusInterface $messageBus,
        private readonly LoggerInterface $logger,
    ) {
    }

    public function notifyResourceShared(
        string $resourceType,
        string $resourceId,
        string $resourceName,
        string $recipientUserId,
        string $sharedByUserId,
        ?string $instanceId,
    ): bool {
        $event = new ResourceShared(
            resourceType: $resourceType,
            resourceId: $resourceId,
            resourceName: $resourceName,
            recipientUserId: $recipientUserId,
            sharedByUserId: $sharedByUserId,
            instanceId: $instanceId,
        );

        try {
            $this->messageBus->dispatch($event);
        } catch (\Throwable $e) {
            $this->logger->error('Failed to publish ResourceShared.', [
                'messageId' => $event->messageId,
                'resourceType' => $resourceType,
                'exception' => $e::class,
            ]);

            return false;
        }

        return true;
    }
}
