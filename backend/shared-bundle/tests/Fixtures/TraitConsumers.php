<?php

declare(strict_types=1);

/*
 * PHPStan analyses a trait only through the classes that use it, and the bundle's traits are used by the services.
 * These minimal consumers (never instantiated) keep the traits covered by the bundle's own analysis.
 */

namespace MyDashboard\Shared\Tests\Fixtures;

use Doctrine\ORM\EntityRepository;
use MyDashboard\Shared\Controller\HealthResponseTrait;
use MyDashboard\Shared\Http\InputPayloadTrait;
use MyDashboard\Shared\Live\LiveVersionTrait;
use MyDashboard\Shared\SoftDelete\SoftDeletableTrait;
use MyDashboard\Shared\SoftDelete\TrashRepositoryTrait;
use MyDashboard\Shared\Testing\OpenApiContractAssertions;
use MyDashboard\Shared\Traits\HasInstanceId;
use MyDashboard\Shared\Traits\SaveRemoveTrait;
use MyDashboard\Shared\Traits\TimestampableTrait;

class TraitEntity
{
    use HasInstanceId;
    use LiveVersionTrait;
    use SoftDeletableTrait;
    use TimestampableTrait;
}

/** @extends EntityRepository<TraitEntity> */
class TraitRepository extends EntityRepository
{
    use SaveRemoveTrait;
    use TrashRepositoryTrait;
}

final class TraitInput
{
    use InputPayloadTrait;
}

final class TraitController
{
    use HealthResponseTrait;
}

final class TraitContractTest
{
    use OpenApiContractAssertions;
}
