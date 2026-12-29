<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Doctrine;

/**
 * Overrides the default (strict) tenant scope of an entity that uses HasInstanceId.
 */
#[\Attribute(\Attribute::TARGET_CLASS)]
final readonly class InstanceScoped
{
    public function __construct(
        public InstanceScope $scope = InstanceScope::Strict,
        public string $reason = '',
    ) {
    }
}
