<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Doctrine;

use Doctrine\ORM\Mapping\ClassMetadata;
use Doctrine\ORM\Query\Filter\SQLFilter;

/**
 * Doctrine SQL filter `instance` (contract K4).
 *
 * Applies to every entity with a mapped `instanceId` field (HasInstanceId trait), unless the
 * entity declares #[InstanceScoped(InstanceScope::Global)]. The filter is enabled only by
 * InstanceRequestListener, after the requested instance has been verified against the JWT,
 * so CLI commands and the Messenger worker (no HTTP request) run unfiltered on purpose.
 *
 * Note: SQL filters affect ORM queries (DQL, repositories, lazy loading), not raw DBAL SQL.
 */
final class InstanceFilter extends SQLFilter
{
    public const NAME = 'instance';
    public const PARAMETER = 'instanceId';
    public const FIELD = 'instanceId';

    /** @var array<class-string, InstanceScope> */
    private static array $scopeCache = [];

    public function addFilterConstraint(ClassMetadata $targetEntity, string $targetTableAlias): string
    {
        if (!$targetEntity->hasField(self::FIELD) || !$this->hasParameter(self::PARAMETER)) {
            return '';
        }

        $scope = self::scopeOf($targetEntity);
        if ($scope === InstanceScope::Global) {
            return '';
        }

        $column = sprintf('%s.%s', $targetTableAlias, $targetEntity->getColumnName(self::FIELD));
        $condition = sprintf('%s = %s', $column, $this->getParameter(self::PARAMETER));

        if ($scope === InstanceScope::IncludeUnassigned) {
            return sprintf('(%s OR %s IS NULL)', $condition, $column);
        }

        return $condition;
    }

    /** @param ClassMetadata<object> $metadata */
    public static function scopeOf(ClassMetadata $metadata): InstanceScope
    {
        $class = $metadata->getName();
        if (isset(self::$scopeCache[$class])) {
            return self::$scopeCache[$class];
        }

        $scope = InstanceScope::Strict;
        $attributes = $metadata->getReflectionClass()->getAttributes(InstanceScoped::class);
        if ($attributes !== []) {
            $scope = $attributes[0]->newInstance()->scope;
        }

        return self::$scopeCache[$class] = $scope;
    }
}
