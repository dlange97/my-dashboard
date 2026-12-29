<?php

declare(strict_types=1);

namespace App\Live;

use App\Entity\InboxNotification;
use App\Repository\InboxNotificationRepository;
use Doctrine\ORM\Event\OnFlushEventArgs;
use Doctrine\ORM\Event\PostFlushEventArgs;
use MyDashboard\Shared\Live\LiveChangeDispatcher;
use MyDashboard\Shared\Live\LiveChangeFactory;
use MyDashboard\Shared\Live\LiveEnvelope;
use MyDashboard\Shared\Live\LiveEvent;
use Psr\Log\LoggerInterface;
use Symfony\Contracts\Service\ResetInterface;

/**
 * E8 InboxChanged (L2): new, read, deleted, cleared. Only to `/i/{instance}/u/{recipient}`, with the recipient's
 * unread count in that instance (the one business-like number the envelope allows, SR-L15). Sent after the commit.
 */
final class InboxLiveListener implements ResetInterface
{
    /** @var array<string, array{0: string, 1: string}> */
    private array $pending = [];

    public function __construct(
        private readonly InboxNotificationRepository $inbox,
        private readonly LiveChangeFactory $factory,
        private readonly LiveChangeDispatcher $dispatcher,
        private readonly LoggerInterface $logger,
    ) {
    }

    public function onFlush(OnFlushEventArgs $args): void
    {
        $uow = $args->getObjectManager()->getUnitOfWork();
        foreach ([$uow->getScheduledEntityInsertions(), $uow->getScheduledEntityUpdates(), $uow->getScheduledEntityDeletions()] as $entities) {
            foreach ($entities as $entity) {
                if ($entity instanceof InboxNotification) {
                    $this->remember($entity->getRecipientUserId(), $entity->getInstanceId());
                }
            }
        }
    }

    public function postFlush(PostFlushEventArgs $args): void
    {
        $this->send();
    }

    /** For changes outside the unit of work (DQL bulk delete of "clear inbox"). */
    public function changed(string $userId, ?string $instanceId): void
    {
        $this->remember($userId, $instanceId);
        $this->send();
    }

    public function reset(): void
    {
        $this->pending = [];
    }

    private function remember(string $userId, ?string $instanceId): void
    {
        if ($instanceId !== null && $instanceId !== '') {
            $this->pending[$userId . '|' . $instanceId] = [$userId, $instanceId];
        }
    }

    private function send(): void
    {
        $pending = $this->pending;
        $this->pending = [];
        try {
            $changes = [];
            foreach ($pending as [$userId, $instanceId]) {
                $unread = $this->inbox->countUnreadByUserInInstance($userId, $instanceId);
                array_push($changes, ...$this->factory->forInstanceUsers(LiveEvent::InboxChanged, LiveEnvelope::TYPE_INBOX, $instanceId, [$userId], $unread));
            }
            $this->dispatcher->queue($changes);
        } catch (\Throwable $e) {
            $this->logger->warning('live_change_build_failed', ['event' => 'live_change_build_failed', 'error' => $e::class]);
        }
    }
}
