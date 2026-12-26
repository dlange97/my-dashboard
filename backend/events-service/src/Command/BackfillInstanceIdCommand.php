<?php

declare(strict_types=1);

namespace App\Command;

use MyDashboard\Shared\Command\AbstractBackfillInstanceIdCommand;
use MyDashboard\Shared\Instance\BackfillTarget;
use Symfony\Component\Console\Attribute\AsCommand;

/**
 * K4 step 1: fill NULL instance_id from the map exported by auth-service (app:export-user-instances).
 */
#[AsCommand(name: 'app:backfill-instance-id', description: 'Fill NULL instance_id from the auth-service userId => instanceId export')]
final class BackfillInstanceIdCommand extends AbstractBackfillInstanceIdCommand
{
    protected function targets(): array
    {
        return [
            BackfillTarget::byUser('event', 'owner_id'),
            BackfillTarget::byUser('route', 'owner_id'),
            BackfillTarget::byUser('map_point', 'owner_id'),
        ];
    }
}
