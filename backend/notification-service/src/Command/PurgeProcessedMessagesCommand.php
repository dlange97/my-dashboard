<?php

declare(strict_types=1);

namespace App\Command;

use Doctrine\DBAL\Connection;
use Doctrine\DBAL\ParameterType;
use MyDashboard\Shared\Command\AbstractPurgeTrashCommand;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Input\InputInterface;
use Symfony\Component\Console\Input\InputOption;
use Symfony\Component\Console\Output\OutputInterface;
use Symfony\Component\Console\Style\SymfonyStyle;

/**
 * `app:purge-processed-messages [--older-than=90d] [--dry-run]` (K5 housekeeping, W5).
 *
 * Deletes idempotency markers of consumed integration events. Safe because Messenger retries end
 * within seconds; only a message replayed from the `failed` transport after the retention period
 * could be processed twice (runbook: retry failed messages before they are 90 days old).
 */
#[AsCommand(
    name: 'app:purge-processed-messages',
    description: 'Deletes processed_message markers older than --older-than (default 90d).',
)]
final class PurgeProcessedMessagesCommand extends Command
{
    private const BATCH_SIZE = 1000;

    public function __construct(private readonly Connection $connection)
    {
        parent::__construct();
    }

    protected function configure(): void
    {
        $this
            ->addOption('older-than', null, InputOption::VALUE_REQUIRED, 'Age in days ("90d") or hours ("12h")', '90d')
            ->addOption('dry-run', null, InputOption::VALUE_NONE, 'Only count the markers that would be deleted');
    }

    protected function execute(InputInterface $input, OutputInterface $output): int
    {
        $io = new SymfonyStyle($input, $output);

        try {
            $cutoff = AbstractPurgeTrashCommand::cutoff((string) $input->getOption('older-than'), new \DateTimeImmutable());
        } catch (\InvalidArgumentException $e) {
            $io->error($e->getMessage());

            return Command::INVALID;
        }

        $cutoffSql = $cutoff->format('Y-m-d H:i:s');

        if ((bool) $input->getOption('dry-run')) {
            $count = (int) $this->connection->fetchOne(
                'SELECT COUNT(*) FROM processed_message WHERE processed_at < ?',
                [$cutoffSql],
            );
            $io->success(sprintf('%d processed_message markers older than %s would be deleted [dry-run].', $count, $cutoffSql));

            return Command::SUCCESS;
        }

        // Small batches keep row locks short next to the worker that inserts markers.
        $deleted = 0;
        do {
            $batch = $this->connection->executeStatement(
                'DELETE FROM processed_message WHERE processed_at < ? ORDER BY processed_at LIMIT ?',
                [$cutoffSql, self::BATCH_SIZE],
                [ParameterType::STRING, ParameterType::INTEGER],
            );
            $deleted += (int) $batch;
        } while ($batch === self::BATCH_SIZE);

        $io->success(sprintf('Deleted %d processed_message markers older than %s.', $deleted, $cutoffSql));

        return Command::SUCCESS;
    }
}
