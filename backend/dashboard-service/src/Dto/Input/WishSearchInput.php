<?php

declare(strict_types=1);

namespace App\Dto\Input;

use MyDashboard\Shared\Http\InputPayloadTrait;
use OpenApi\Attributes as OA;
use Symfony\Component\Validator\Constraints as Assert;

/** POST /dashboard/wish-search. */
#[OA\Schema(required: ['topic'])]
final class WishSearchInput
{
    use InputPayloadTrait;

    #[Assert\NotBlank]
    #[OA\Property(description: 'Topic key from GET /dashboard/wish-search/topics.', example: 'real-estate')]
    public ?string $topic;

    /** @var array<string, mixed>|null */
    #[OA\Property(description: 'Topic-specific criteria (see the topic fields).', type: 'object', additionalProperties: true, nullable: true)]
    public ?array $criteria;

    #[Assert\Positive]
    #[OA\Property(description: 'Max results; clamped to the configured maximum.', nullable: true)]
    public ?int $limit;
}
