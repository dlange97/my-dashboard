<?php

declare(strict_types=1);

namespace App\Dto\Input;

use MyDashboard\Shared\Http\InputPayloadTrait;
use OpenApi\Attributes as OA;
use Symfony\Component\Validator\Constraints as Assert;

/**
 * PUT /notification/settings/templates/{templateKey}: `channels` (preferred) or the legacy flat
 * fields (`inboxEnabled`, `inboxTitle`, ...; deprecated). Only the sent fields change.
 */
final class TemplateUpdateInput
{
    use InputPayloadTrait;

    #[Assert\Valid]
    public ?TemplateChannelsInput $channels;

    #[OA\Property(deprecated: true)]
    public ?bool $inboxEnabled;
    #[OA\Property(deprecated: true)]
    public ?string $inboxTitle;
    #[OA\Property(deprecated: true)]
    public ?string $inboxBody;
    #[OA\Property(deprecated: true)]
    public ?bool $emailEnabled;
    #[OA\Property(deprecated: true)]
    public ?string $emailTitle;
    #[OA\Property(deprecated: true)]
    public ?string $emailBody;
    #[OA\Property(deprecated: true)]
    public ?bool $pushEnabled;
    #[OA\Property(deprecated: true)]
    public ?string $pushTitle;
    #[OA\Property(deprecated: true)]
    public ?string $pushBody;
}
