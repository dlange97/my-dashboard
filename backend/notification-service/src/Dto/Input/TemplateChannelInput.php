<?php

declare(strict_types=1);

namespace App\Dto\Input;

use MyDashboard\Shared\Http\InputPayloadTrait;
use OpenApi\Attributes as OA;
use Symfony\Component\Validator\Constraints as Assert;

/** One channel of a notification template; only the sent fields change. Empty title/body restores the default. */
final class TemplateChannelInput
{
    use InputPayloadTrait;

    public ?bool $enabled;

    #[Assert\Length(max: 255)]
    #[OA\Property(description: 'Supports {{placeholders}}; empty = default text.')]
    public ?string $title;

    #[Assert\Length(max: 10000)]
    #[OA\Property(description: 'Supports {{placeholders}}; empty = default text.')]
    public ?string $body;
}
