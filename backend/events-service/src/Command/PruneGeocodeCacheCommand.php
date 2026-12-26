<?php

declare(strict_types=1);

namespace App\Command;

use App\Geocoding\GeocodeCache;
use Psr\Log\LoggerInterface;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Input\InputInterface;
use Symfony\Component\Console\Input\InputOption;
use Symfony\Component\Console\Output\OutputInterface;

/**
 * GEO-P17: keeps the geocoding result cache bounded. Deletes expired entries, then the oldest above the limit,
 * and logs a warning when the limit was hit (alarm). Scheduled daily (src/Schedule.php).
 */
#[AsCommand(name: 'app:geocoding:prune-cache', description: 'Deletes expired and surplus geocoding cache entries (G1).')]
final class PruneGeocodeCacheCommand extends Command
{
    public function __construct(
        private readonly GeocodeCache $cache,
        private readonly LoggerInterface $logger,
        private readonly int $maxEntries,
    ) {
        parent::__construct();
    }

    protected function configure(): void
    {
        $this->addOption('max-entries', null, InputOption::VALUE_REQUIRED, 'Upper bound of entries (default: GEOCODING_CACHE_MAX_ENTRIES).');
    }

    protected function execute(InputInterface $input, OutputInterface $output): int
    {
        $option = $input->getOption('max-entries');
        $max = is_string($option) && ctype_digit($option) ? (int) $option : $this->maxEntries;
        $stats = $this->cache->prune(max(1, $max));

        $context = $stats + ['max_entries' => $max];
        if ($stats['overflow'] > 0) {
            $this->logger->warning('geocoding.cache_limit_reached', $context);
        } else {
            $this->logger->info('geocoding.cache_pruned', $context);
        }
        $output->writeln(sprintf('expired=%d overflow=%d remaining=%d', $stats['expired'], $stats['overflow'], $stats['remaining']));

        return Command::SUCCESS;
    }
}
