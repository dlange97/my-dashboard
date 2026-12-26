<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Message;

/**
 * @deprecated since W3 (contract K5), use AccessRequested. Kept only so the notification worker can
 *             drain messages already queued by an older auth-service; remove after one release.
 */
final class RequestAccessNotificationMessage
{
    /**
     * @param array<string, mixed> $requester
     * @param array<int, array{id:string,email:string}> $recipients
     */
    public function __construct(
        private readonly array $requester,
        private readonly array $recipients,
    ) {
    }

    /** @return array<string, mixed> */
    public function getRequester(): array
    {
        return $this->requester;
    }

    /** @return array<int, array{id:string,email:string}> */
    public function getRecipients(): array
    {
        return $this->recipients;
    }
}
