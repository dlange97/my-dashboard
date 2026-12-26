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
            BackfillTarget::byUser('note', 'owner_id'),
            BackfillTarget::byUser('shopping_list', 'owner_id'),
            BackfillTarget::byParent('shopping_list_product', 'shopping_list_id', 'shopping_list'),
            BackfillTarget::byUser('todo_item', 'owner_id'),
        ];
    }
}
