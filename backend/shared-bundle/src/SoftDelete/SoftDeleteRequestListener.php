<?php

declare(strict_types=1);

namespace MyDashboard\Shared\SoftDelete;

use Doctrine\ORM\EntityManagerInterface;
use Doctrine\Persistence\ManagerRegistry;
use Symfony\Component\HttpKernel\Event\RequestEvent;

/**
 * Enables the `soft_delete` filter for every HTTP request (contract K6), so routes, repositories
 * and mapped route parameters never see rows in the trash. Register on kernel.request.
 */
final readonly class SoftDeleteRequestListener
{
    public function __construct(private ManagerRegistry $doctrine)
    {
    }

    public function onKernelRequest(RequestEvent $event): void
    {
        if (!$event->isMainRequest()) {
            return;
        }

        foreach ($this->doctrine->getManagers() as $manager) {
            if (!$manager instanceof EntityManagerInterface) {
                continue;
            }
            if ($manager->getConfiguration()->getFilterClassName(SoftDeleteFilter::NAME) === null) {
                continue;
            }

            $manager->getFilters()->enable(SoftDeleteFilter::NAME);
        }
    }
}
