<?php

declare(strict_types=1);

namespace App\EventListener;

use Doctrine\Persistence\ManagerRegistry;
use MyDashboard\Shared\EventListener\InstanceRequestListener as SharedInstanceRequestListener;
use Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorageInterface;

/**
 * Verifies X-Instance-Id against the JWT `instances` claim (contract K4). See the shared parent.
 */
final readonly class InstanceRequestListener extends SharedInstanceRequestListener
{
    public function __construct(
        TokenStorageInterface $tokenStorage,
        ManagerRegistry $doctrine,
    ) {
        parent::__construct(
            [
                '/notification/health',
                '/notification/ready',
                '/notification/docs',
            ],
            $tokenStorage,
            $doctrine,
        );
    }
}
