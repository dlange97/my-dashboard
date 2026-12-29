<?php

declare(strict_types=1);

namespace App\Command;

use Symfony\Component\Console\Attribute\AsCommand;

#[AsCommand(name: 'app:platform:revoke', description: 'Revoke the platform role (platform.manage) from an account')]
final class PlatformRevokeCommand extends PlatformRoleCommand
{
    protected function grants(): bool
    {
        return false;
    }
}
