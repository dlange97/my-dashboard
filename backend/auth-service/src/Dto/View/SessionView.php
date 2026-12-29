<?php

declare(strict_types=1);

namespace App\Dto\View;

use OpenApi\Attributes as OA;

/**
 * Session response (contract K1) of login, token refresh and checkout.
 * Web: tokens only in httpOnly cookies. Token clients (`X-Client-Type: mobile` or `desktop`): `token` and `refresh_token` in the body.
 */
#[OA\Schema(required: ['user', 'refreshExpiresAt'])]
final class SessionView
{
    public UserView $user;

    #[OA\Property(description: 'Access token (JWT); token clients (mobile, desktop) only.', nullable: true)]
    public ?string $token;

    #[OA\Property(property: 'refresh_token', description: 'Refresh token; token clients (mobile, desktop) only.', nullable: true)]
    public ?string $refresh_token;

    #[OA\Property(
        property: 'refreshExpiresAt',
        description: 'Absolute expiry of the session (refresh token family) in ISO 8601 UTC; slides with every refresh. Clients limit their offline copy to min(30 days, this) (SR-C38), comparing with their own clock with a tolerance. Web, mobile and desktop.',
        type: 'string',
        format: 'date-time',
        example: '2027-01-23T10:00:00Z',
    )]
    public string $refreshExpiresAt;
}
