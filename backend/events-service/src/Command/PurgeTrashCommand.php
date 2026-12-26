<?php

declare(strict_types=1);

namespace App\Command;

use App\Entity\Event;
use MyDashboard\Shared\Command\AbstractPurgeTrashCommand;
use Symfony\Component\Console\Attribute\AsCommand;

#[AsCommand(name: 'app:purge-trash', description: 'Permanently deletes events from the trash (K6).')]
final class PurgeTrashCommand extends AbstractPurgeTrashCommand
{
    protected function trashableEntities(): array
    {
        return [Event::class];
    }
}
