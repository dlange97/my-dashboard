<?php

declare(strict_types=1);

namespace App\Command;

use Doctrine\DBAL\Connection;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Input\InputInterface;
use Symfony\Component\Console\Input\InputOption;
use Symfony\Component\Console\Output\OutputInterface;
use Symfony\Component\Console\Style\SymfonyStyle;

/**
 * `app:ai-audit:purge [--months=12] [--dry-run]`: retention of the AI integration audit trail (SR-11/SR-21).
 * Scheduled daily (src/Schedule.php). The only code path that deletes audit rows.
 */
#[AsCommand(name: 'app:ai-audit:purge', description: 'Deletes AI integration audit rows older than --months (default 12).')]
final class AiAuditPurgeCommand extends Command
{
    private const BATCH = 1000;

    public function __construct(private readonly Connection $connection)
    {
        parent::__construct();
    }

    protected function configure(): void
    {
        $this
            ->addOption('months', null, InputOption::VALUE_REQUIRED, 'Retention in months (>= 1)', '12')
            ->addOption('dry-run', null, InputOption::VALUE_NONE, 'Only count the rows that would be deleted');
    }

    protected function execute(InputInterface $input, OutputInterface $output): int
    {
        $io = new SymfonyStyle($input, $output);
        $months = (string) $input->getOption('months');
        if (!ctype_digit($months) || (int) $months < 1) {
            $io->error('--months must be a positive integer.');

            return Command::FAILURE;
        }
        $cutoff = (new \DateTimeImmutable())->modify('-' . (int) $months . ' months')->format('Y-m-d H:i:s');

        if ($input->getOption('dry-run')) {
            $count = (int) $this->connection->fetchOne('SELECT COUNT(*) FROM ai_integration_audit WHERE occurred_at < :cutoff', ['cutoff' => $cutoff]);
            $io->success(sprintf('%d audit rows older than %s would be deleted [dry-run].', $count, $cutoff));

            return Command::SUCCESS;
        }

        $total = 0;
        do {
            $deleted = (int) $this->connection->executeStatement(
                'DELETE FROM ai_integration_audit WHERE occurred_at < :cutoff LIMIT ' . self::BATCH,
                ['cutoff' => $cutoff],
            );
            $total += $deleted;
        } while ($deleted === self::BATCH);

        $io->success(sprintf('Deleted %d audit rows older than %s.', $total, $cutoff));

        return Command::SUCCESS;
    }
}
