<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Security;

/**
 * K1/K4: shape every access JWT of the current auth service has. Tokens issued before instance memberships existed
 * carry no `instances` claim and were valid for 30 days; both marks make them invalid.
 */
final class AccessTokenClaims
{
    public const MAX_LIFETIME_SECONDS = 3600;

    /** @param array<string, mixed> $payload */
    public static function isCurrent(array $payload): bool
    {
        $iat = $payload['iat'] ?? null;
        $exp = $payload['exp'] ?? null;

        return is_array($payload['instances'] ?? null)
            && is_int($iat)
            && is_int($exp)
            && $exp - $iat <= self::MAX_LIFETIME_SECONDS;
    }
}
