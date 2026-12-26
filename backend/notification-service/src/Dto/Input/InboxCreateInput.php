<?php

declare(strict_types=1);

namespace App\Dto\Input;

use MyDashboard\Shared\Http\InputPayloadTrait;
use OpenApi\Attributes as OA;
use Symfony\Component\Validator\Constraints as Assert;

/** POST /notification/inbox: a notification for the current user (diagnostics/testing). Defaults apply to absent fields. */
final class InboxCreateInput
{
    use InputPayloadTrait;

    #[Assert\Email]
    #[OA\Property(default: 'user@example.com')]
    public ?string $recipientEmail;

    #[Assert\Length(max: 100)]
    #[OA\Property(default: 'request-access')]
    public ?string $type;

    #[Assert\Length(max: 255)]
    #[OA\Property(default: 'Request access')]
    public ?string $title;

    #[OA\Property(default: 'User requested access.')]
    public ?string $body;

    /** @var array<string, mixed>|null */
    #[OA\Property(type: 'object', additionalProperties: true, nullable: true)]
    public ?array $payload;
}
