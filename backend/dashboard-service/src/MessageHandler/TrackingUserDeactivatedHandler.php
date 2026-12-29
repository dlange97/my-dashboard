<?php

declare(strict_types=1);

namespace App\MessageHandler;

use App\Tracking\TrackingStore;
use MyDashboard\Shared\Message\UserDeactivated;
use Symfony\Component\Messenger\Attribute\AsMessageHandler;

/** SR-T24: a deactivated author must not keep spending money through the schedule of their topics. */
#[AsMessageHandler(fromTransport: 'user_events')]
final readonly class TrackingUserDeactivatedHandler
{
    public function __construct(private TrackingStore $store)
    {
    }

    public function __invoke(UserDeactivated $message): void
    {
        $this->store->pauseTopicsOfUser($message->userId);
        // SR-ZB33: the note stays as content of the household, without its author.
        $this->store->forgetAnnotator($message->userId);
    }
}
