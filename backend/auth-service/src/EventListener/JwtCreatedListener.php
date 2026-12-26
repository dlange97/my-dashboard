<?php

declare(strict_types=1);

namespace App\EventListener;

use App\Entity\User;
use App\Security\PermissionService;
use App\Service\JwtSessionTtlResolver;
use Lexik\Bundle\JWTAuthenticationBundle\Event\JWTCreatedEvent;

/**
 * Enriches the access JWT. Its lifetime (`exp`) is JWT_TOKEN_TTL (lexik `token_ttl`, 900 s by default);
 * `sessionTtlSeconds` is the lifetime of the session, i.e. of the refresh token (JwtSessionSetting).
 */
class JwtCreatedListener
{
    public function __construct(
        private readonly PermissionService $permissionService,
        private readonly JwtSessionTtlResolver $jwtSessionTtlResolver,
    ) {
    }

    public function onJWTCreated(JWTCreatedEvent $event): void
    {
        $user = $event->getUser();
        if (!$user instanceof User) {
            return;
        }

        $instances = $user->getInstanceIds();

        $payload = $event->getData();
        $payload['id'] = $user->getId();
        $payload['firstName'] = $user->getFirstName();
        $payload['lastName'] = $user->getLastName();
        $payload['instances'] = $instances;
        $payload['instanceId'] = count($instances) === 1 ? $instances[0] : null;
        $payload['permissions'] = $this->permissionService->getPermissionsForUser($user);
        $payload['sessionTtlSeconds'] = $this->jwtSessionTtlResolver->resolve();

        $event->setData($payload);
    }
}
