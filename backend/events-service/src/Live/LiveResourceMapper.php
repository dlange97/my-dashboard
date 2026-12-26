<?php

declare(strict_types=1);

namespace App\Live;

use App\Entity\Event;
use App\Entity\MapPoint;
use App\Entity\Route;
use MyDashboard\Shared\Live\LiveEnvelope;
use MyDashboard\Shared\Live\LiveResource;
use MyDashboard\Shared\Live\LiveResourceMapperInterface;

/**
 * L2: live aggregates of events-service (E1-E6). Events: owner + shared (as the API, ResourceAccessService).
 * Map points and routes: owner only (the API never shows them to anybody else).
 */
final class LiveResourceMapper implements LiveResourceMapperInterface
{
    public function describe(object $entity): ?LiveResource
    {
        return match (true) {
            $entity instanceof Event => new LiveResource(
                LiveEnvelope::TYPE_EVENT,
                $entity->getId() !== null ? (string) $entity->getId() : null,
                $entity->getInstanceId(),
                $entity->getOwnerId(),
                $entity->getSharedWithUserIds(),
                $entity->getVersion(),
            ),
            $entity instanceof MapPoint => new LiveResource(
                LiveEnvelope::TYPE_MAP_POINT,
                $entity->getId() !== null ? (string) $entity->getId() : null,
                $entity->getInstanceId(),
                $entity->getOwnerId(),
                [],
                $entity->getVersion(),
            ),
            $entity instanceof Route => new LiveResource(
                LiveEnvelope::TYPE_ROUTE,
                $entity->getId() !== null ? (string) $entity->getId() : null,
                $entity->getInstanceId(),
                $entity->getOwnerId(),
                [],
                $entity->getVersion(),
            ),
            default => null,
        };
    }

    public function parentOf(object $entity): ?object
    {
        return null;
    }

    public function sharingField(object $entity): ?string
    {
        return $entity instanceof Event ? 'sharedWithUserIds' : null;
    }
}
