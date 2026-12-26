<?php

declare(strict_types=1);

namespace MyDashboard\Shared\SoftDelete;

use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Mapping\ClassMetadata;
use Doctrine\ORM\Query\Filter\SQLFilter;

/**
 * Doctrine SQL filter `soft_delete` (contract K6): hides rows in the trash (`deleted_at IS NOT NULL`).
 *
 * Enabled for HTTP requests by SoftDeleteRequestListener. CLI (app:purge-trash) and the Messenger
 * worker run without it. Trash listing and restore bypass it explicitly with withoutFilter().
 */
final class SoftDeleteFilter extends SQLFilter
{
    public const NAME = 'soft_delete';
    public const FIELD = 'deletedAt';

    public function addFilterConstraint(ClassMetadata $targetEntity, string $targetTableAlias): string
    {
        if (!$targetEntity->getReflectionClass()->implementsInterface(SoftDeletableInterface::class)) {
            return '';
        }

        return sprintf('%s.%s IS NULL', $targetTableAlias, $targetEntity->getColumnName(self::FIELD));
    }

    /**
     * Runs $callback with the filter disabled (restores the previous state afterwards).
     *
     * @template T
     * @param callable(): T $callback
     * @return T
     */
    public static function withoutFilter(EntityManagerInterface $em, callable $callback): mixed
    {
        $filters = $em->getFilters();
        $wasEnabled = $filters->isEnabled(self::NAME);
        if ($wasEnabled) {
            $filters->disable(self::NAME);
        }

        try {
            return $callback();
        } finally {
            if ($wasEnabled) {
                $filters->enable(self::NAME);
            }
        }
    }
}
