<?php

declare(strict_types=1);

namespace App\Tests\Service;

use App\Entity\NotificationTemplate;
use App\Service\TemplateUpdate\TemplateChannelUpdaterInterface;

final class ChannelPayloadSpy implements TemplateChannelUpdaterInterface
{
    /** @var array<string, mixed> */
    public array $receivedPayload = [];

    public function __construct(private readonly string $channel)
    {
    }

    public function channel(): string
    {
        return $this->channel;
    }

    public function update(NotificationTemplate $template, array $payload): void
    {
        $this->receivedPayload = $payload;
    }
}
