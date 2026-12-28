<?php

declare(strict_types=1);

namespace App\MessageHandler;

use App\Message\TrackingRunRequested;
use App\Tracking\TrackingRunner;
use Symfony\Component\Messenger\Attribute\AsMessageHandler;

#[AsMessageHandler(fromTransport: 'tracking')]
final readonly class TrackingRunHandler
{
    public function __construct(private TrackingRunner $runner)
    {
    }

    public function __invoke(TrackingRunRequested $message): void
    {
        $this->runner->execute($message->runId);
    }
}
