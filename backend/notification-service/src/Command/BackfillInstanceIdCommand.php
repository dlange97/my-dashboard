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
            // notification_template is global (InstanceScope::Global): not backfilled.
            BackfillTarget::byUser('inbox_notification', 'recipient_user_id'),
        ];
    }
}
