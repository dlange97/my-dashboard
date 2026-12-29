<?php

declare(strict_types=1);

namespace App\Dto\Input;

use MyDashboard\Shared\Http\InputPayloadTrait;
use Symfony\Component\Validator\Constraints as Assert;

/** Channels of a notification template (inbox, e-mail, push). */
final class TemplateChannelsInput
{
    use InputPayloadTrait;

    #[Assert\Valid]
    public ?TemplateChannelInput $inbox;

    #[Assert\Valid]
    public ?TemplateChannelInput $email;

    #[Assert\Valid]
    public ?TemplateChannelInput $push;
}
