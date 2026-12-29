<?php

declare(strict_types=1);

namespace MyDashboard\Shared\OpenApi;

use OpenApi\Attributes as OA;

/** Documentation model of the RFC 7807 error body (contract K2). Not instantiated at runtime. */
#[OA\Schema(
    schema: 'Problem',
    description: 'RFC 7807 problem details (`application/problem+json`).',
    required: ['type', 'title', 'status', 'detail', 'error'],
)]
final class Problem
{
    #[OA\Property(description: 'Always `about:blank`.', example: 'about:blank')]
    public string $type = 'about:blank';

    #[OA\Property(description: 'Short summary of the problem type.', example: 'Validation failed')]
    public string $title;

    #[OA\Property(description: 'HTTP status code.', example: 422)]
    public int $status;

    #[OA\Property(description: 'Human-readable explanation.', example: 'title: This value should not be blank.')]
    public string $detail;

    /** @var list<Violation>|null */
    #[OA\Property(description: 'Field errors (422 only).', nullable: true)]
    public ?array $violations = null;

    #[OA\Property(
        description: 'Stable machine-readable error code, set when a client must react to this error specifically (match on it, not on `detail`). Known: `instance_required` (400), `instance_access_denied` (403), `instance_membership_missing` (401), `rate_limited` (429); session refresh (401): `refresh_missing`, `refresh_invalid`, `refresh_expired`, `refresh_revoked`, `refresh_reused`, `account_inactive`, `client_type_mismatch`; sharing: `share_target_invalid` (422), `auth_unavailable` (503).',
        nullable: true,
        example: 'instance_access_denied',
    )]
    public ?string $code = null;

    #[OA\Property(description: 'Deprecated alias of `detail` (transition period, K2).', deprecated: true)]
    public string $error;

    #[OA\Property(description: 'Correlation ID of the request (same as the X-Request-Id header).', nullable: true)]
    public ?string $requestId = null;
}
