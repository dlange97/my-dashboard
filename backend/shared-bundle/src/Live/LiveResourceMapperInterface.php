<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Live;

/**
 * Per service: which entities are live aggregates (E1-E6) and which are children of one (a product of a shopping list:
 * its change is an E2 of the list and bumps the list's version). Implemented in each service, used by
 * LiveResourceListener.
 */
interface LiveResourceMapperInterface
{
    /** The aggregate as the live layer sees it, or null when the entity is not a live aggregate. */
    public function describe(object $entity): ?LiveResource;

    /** The aggregate a child entity belongs to (must itself be described), or null. */
    public function parentOf(object $entity): ?object;

    /** Name of the mapped field holding the shared-with user ids (E5/E6 are computed from its change set), or null. */
    public function sharingField(object $entity): ?string;
}
