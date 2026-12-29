<?php

declare(strict_types=1);

namespace App\Command;

use App\Tracking\TrackingStore;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Input\InputInterface;
use Symfony\Component\Console\Output\OutputInterface;

/** Retention: unsaved results without a status or note 90 days, notes and prices of hidden results 90 days from hiding, runs 12 months, search suggestions 30 days, deleted topics 30 days. */
#[AsCommand(name: 'app:tracking:purge', description: 'Removes expired tracking data.')]
final class TrackingPurgeCommand extends Command
{
    public function __construct(private readonly TrackingStore $store)
    {
        parent::__construct();
    }

    protected function execute(InputInterface $input, OutputInterface $output): int
    {
        $output->writeln(sprintf('Removed %d tracking row(s).', $this->store->purge()));

        return Command::SUCCESS;
    }
}
