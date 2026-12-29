<?php

declare(strict_types=1);

namespace App\Dto\View;

use OpenApi\Attributes as OA;

/** Response model (OpenAPI only) of NotificationService::serializeInbox(); kept in sync by ApiContractTest. */
#[OA\Schema(required: ['id', 'type', 'title', 'body', 'isRead'])]
final class InboxNotificationView
{
    public int $id;
    #[OA\Property(example: 'resource-shared')]
    public string $type;
    public string $title;
    public string $body;
    public bool $isRead;
    /** @var array<string, mixed>|null */
    #[OA\Property(type: 'object', additionalProperties: true, nullable: true)]
    public ?array $payload;
    #[OA\Property(format: 'date-time')]
    public ?string $createdAt;
    #[OA\Property(format: 'date-time')]
    public ?string $readAt;
}
