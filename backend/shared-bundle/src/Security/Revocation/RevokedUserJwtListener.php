<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Security\Revocation;

use Lexik\Bundle\JWTAuthenticationBundle\Event\JWTDecodedEvent;

/**
 * K33 / SR-L19 (3): an access JWT of a deactivated user, issued at or before the deactivation, is invalid (lexik
 * answers 401 "Invalid JWT Token", as problem+json through JwtProblemResponseSubscriber). A token without `iat` or
 * without the user id is invalid as well: auth always sets both.
 *
 * Fail closed: a database error propagates (the request fails) instead of letting the token through.
 */
final readonly class RevokedUserJwtListener
{
    public function __construct(private RevokedUserStore $store)
    {
    }

    public function __invoke(JWTDecodedEvent $event): void
    {
        if (!$event->isValid()) {
            return;
        }
        $payload = $event->getPayload();
        $userId = $payload['id'] ?? null;
        $iat = $payload['iat'] ?? null;
        if (!is_string($userId) || !RevokedUserStore::isValidUserId($userId) || !is_int($iat)) {
            $event->markAsInvalid();

            return;
        }

        $revokedAt = $this->store->revokedAt($userId);
        if ($revokedAt !== null && $iat <= $revokedAt) {
            $event->markAsInvalid();
        }
    }
}
