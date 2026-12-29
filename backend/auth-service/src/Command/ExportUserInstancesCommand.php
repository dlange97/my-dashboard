<?php

declare(strict_types=1);

namespace App\Command;

use App\Service\UserInstanceMapExporter;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Input\InputInterface;
use Symfony\Component\Console\Input\InputOption;
use Symfony\Component\Console\Output\OutputInterface;
use Symfony\Component\Console\Style\SymfonyStyle;

/**
 * Exports the userId => instanceId map (JSON) consumed by `app:backfill-instance-id <file>`
 * in dashboard-, events- and notification-service (contract K4). No cross-database queries.
 */
#[AsCommand(
    name: 'app:export-user-instances',
    description: 'Export the userId => instanceId map (JSON) for the instance_id backfill in other services',
)]
final class ExportUserInstancesCommand extends Command
{
    public function __construct(private readonly UserInstanceMapExporter $exporter)
    {
        parent::__construct();
    }

    protected function configure(): void
    {
        $this->addOption('output', 'o', InputOption::VALUE_REQUIRED, 'Write the JSON to this file instead of STDOUT');
    }

    protected function execute(InputInterface $input, OutputInterface $output): int
    {
        $map  = $this->exporter->export();
        $json = json_encode(
            ['generatedAt' => (new \DateTimeImmutable())->format(DATE_ATOM)] + $map,
            JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR,
        );

        $file = $input->getOption('output');
        if (!is_string($file) || $file === '') {
            $output->writeln($json);

            return Command::SUCCESS;
        }

        $io = new SymfonyStyle($input, $output);
        if (file_put_contents($file, $json . PHP_EOL) === false) {
            $io->error(sprintf('Could not write "%s".', $file));

            return Command::FAILURE;
        }

        $io->success(sprintf(
            'Exported %d users to %s (%d skipped).',
            count($map['users']),
            $file,
            count($map['skipped']),
        ));

        return Command::SUCCESS;
    }
}
