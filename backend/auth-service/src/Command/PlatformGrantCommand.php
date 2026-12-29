<?php

declare(strict_types=1);

namespace App\Command;

use Symfony\Component\Console\Attribute\AsCommand;

#[AsCommand(name: 'app:platform:grant', description: 'Grant the platform role (platform.manage) to an existing account')]
final class PlatformGrantCommand extends PlatformRoleCommand
{
    protected function grants(): bool
    {
        return true;
    }
}
