<?php

declare(strict_types=1);

namespace App\Live;

use App\Entity\Note;
use App\Entity\ShareableResourceInterface;
use App\Entity\ShoppingList;
use App\Entity\ShoppingListProduct;
use App\Entity\TodoItem;
use MyDashboard\Shared\Live\LiveEnvelope;
use MyDashboard\Shared\Live\LiveResource;
use MyDashboard\Shared\Live\LiveResourceMapperInterface;
use MyDashboard\Shared\Live\LiveVersionedInterface;

/**
 * L2: live aggregates of dashboard-service (E1-E6): todos, notes, shopping lists (a product change is an E2 of its
 * list). Recipients = owner + shared, the same rule as the API (ShareableResourceInterface). Checklists only send E7
 * (ChecklistLiveNotifier), AI integrations nothing (E14 does not exist, K34).
 */
final class LiveResourceMapper implements LiveResourceMapperInterface
{
    private const TYPES = [
        TodoItem::class => LiveEnvelope::TYPE_TODO,
        Note::class => LiveEnvelope::TYPE_NOTE,
        ShoppingList::class => LiveEnvelope::TYPE_SHOPPING_LIST,
    ];

    public function describe(object $entity): ?LiveResource
    {
        $type = self::TYPES[$entity::class] ?? null;
        if ($type === null || !$entity instanceof ShareableResourceInterface || !$entity instanceof LiveVersionedInterface) {
            return null;
        }
        $id = method_exists($entity, 'getId') ? $entity->getId() : null;

        return new LiveResource(
            $type,
            $id !== null ? (string) $id : null,
            $entity->getInstanceId(),
            $entity->getOwnerId(),
            $entity->getSharedWithUserIds(),
            $entity->getVersion(),
        );
    }

    public function parentOf(object $entity): ?object
    {
        return $entity instanceof ShoppingListProduct ? $entity->getShoppingList() : null;
    }

    public function sharingField(object $entity): ?string
    {
        return isset(self::TYPES[$entity::class]) ? 'sharedWithUserIds' : null;
    }
}
