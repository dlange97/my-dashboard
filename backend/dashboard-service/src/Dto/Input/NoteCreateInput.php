<?php

declare(strict_types=1);

namespace App\Dto\Input;

use MyDashboard\Shared\Http\InputPayloadTrait;
use OpenApi\Attributes as OA;
use Symfony\Component\Validator\Constraints as Assert;

/** POST /dashboard/notes. */
#[OA\Schema(required: ['title'])]
final class NoteCreateInput
{
    use InputPayloadTrait;

    #[Assert\NotBlank]
    #[Assert\Length(max: 500)]
    #[OA\Property(example: 'Groceries')]
    public ?string $title;

    #[Assert\Length(max: 60000, countUnit: Assert\Length::COUNT_BYTES, maxMessage: 'Content must not exceed 60000 bytes.')]
    #[OA\Property(description: 'HTML; sanitized server-side (allow-list). At most 60000 bytes and 64 levels of nesting (422).', nullable: true, maxLength: 60000)]
    public ?string $content;

    #[OA\Property(description: 'Hex color; any other value falls back to the default #fef3c7.', example: '#fef3c7', nullable: true)]
    public ?string $color;
}
