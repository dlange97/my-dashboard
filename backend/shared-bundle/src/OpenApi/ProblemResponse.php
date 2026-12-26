<?php

declare(strict_types=1);

namespace MyDashboard\Shared\OpenApi;

use Nelmio\ApiDocBundle\Attribute\Model;
use OpenApi\Attributes as OA;

/**
 * Error response of an operation: `application/problem+json` with the Problem schema (K2).
 * Usage: `#[ProblemResponse(404)]`, optionally with a specific description.
 */
#[\Attribute(\Attribute::TARGET_METHOD | \Attribute::TARGET_CLASS | \Attribute::IS_REPEATABLE)]
final class ProblemResponse extends OA\Response
{
    private const DESCRIPTIONS = [
        400 => 'Malformed JSON or invalid request.',
        401 => 'Missing, invalid or expired access token.',
        403 => 'Missing permission or no access to the instance/resource.',
        404 => 'Resource not found.',
        409 => 'Conflict with the current state.',
        415 => 'Unsupported Content-Type (send application/json).',
        422 => 'Validation failed (see `violations`).',
        429 => 'Too many requests (rate limit).',
        502 => 'Upstream failure.',
        503 => 'A dependency is temporarily unavailable; retry later (`Retry-After`).',
    ];

    public function __construct(int $status, ?string $description = null)
    {
        parent::__construct(
            response: $status,
            description: $description ?? (self::DESCRIPTIONS[$status] ?? 'Error.'),
            content: new OA\MediaType(
                mediaType: 'application/problem+json',
                schema: new OA\Schema(ref: new Model(type: Problem::class)),
            ),
        );
    }
}
