<?php

declare(strict_types=1);

namespace App\EventListener;

use MyDashboard\Shared\EventListener\InstanceRequestListener as SharedInstanceRequestListener;
use Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorageInterface;

/**
 * Verifies X-Instance-Id against the JWT `instances` claim (contract K4). See the shared parent.
 */
final readonly class InstanceRequestListener extends SharedInstanceRequestListener
{
    public function __construct(
        TokenStorageInterface $tokenStorage,
    ) {
        parent::__construct(
            [
                '/auth/health',
                '/auth/ready',
                '/auth/login',
                '/auth/logout',
                '/auth/token',
                '/auth/me',
                '/auth/validate',
                '/auth/request-access',
                '/auth/checkout',
                // Public invitation links (validate / set password): no instance context yet.
                '/auth/invite/',
                '/auth/register',
                '/auth/docs',
                '/auth/instances',
                '/auth/my-instances',
                // L2 (D-L3): the subscriber token covers every instance of the user, so it has no instance context.
                '/auth/live/token',
            ],
            $tokenStorage,
            null,
        );
    }
}
