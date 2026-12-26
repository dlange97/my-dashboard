<?php

declare(strict_types=1);

namespace App\Dto\Input;

use MyDashboard\Shared\Http\InputPayloadTrait;
use OpenApi\Attributes as OA;
use Symfony\Component\Validator\Constraints as Assert;

/** PUT /notification/inbox/{id}: only the sent (non-null) fields change. */
final class InboxUpdateInput
{
    use InputPayloadTrait;

    #[Assert\Length(max: 255)]
    public ?string $title;

    public ?string $body;

    /** @var array<string, mixed>|null */
    #[OA\Property(type: 'object', additionalProperties: true, nullable: true)]
    public ?array $payload;
}
