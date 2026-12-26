<?php

declare(strict_types=1);

namespace App\Command;

use App\Entity\Note;
use App\Entity\ShoppingList;
use App\Entity\TodoItem;
use MyDashboard\Shared\Command\AbstractPurgeTrashCommand;
use Symfony\Component\Console\Attribute\AsCommand;

#[AsCommand(name: 'app:purge-trash', description: 'Permanently deletes notes, todos and shopping lists from the trash (K6).')]
final class PurgeTrashCommand extends AbstractPurgeTrashCommand
{
    protected function trashableEntities(): array
    {
        return [Note::class, TodoItem::class, ShoppingList::class];
    }
}
