<?php

declare(strict_types=1);

namespace App\Security;

use Lexik\Bundle\JWTAuthenticationBundle\Event\JWTDecodedEvent;
use MyDashboard\Shared\Security\AccessTokenClaims;
use Symfony\Component\EventDispatcher\Attribute\AsEventListener;

/** The other services check this in RevokedUserJwtListener, which needs a table auth does not have. */
#[AsEventListener(event: 'lexik_jwt_authentication.on_jwt_decoded')]
final class LegacyTokenListener
{
    public function __invoke(JWTDecodedEvent $event): void
    {
        if (!AccessTokenClaims::isCurrent($event->getPayload())) {
            $event->markAsInvalid();
        }
    }
}
