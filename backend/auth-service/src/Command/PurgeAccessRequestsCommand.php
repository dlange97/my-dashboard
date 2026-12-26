<?php

declare(strict_types=1);

namespace App\Command;

use App\Repository\AccessRequestRepository;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Input\InputInterface;
use Symfony\Component\Console\Input\InputOption;
use Symfony\Component\Console\Output\OutputInterface;
use Symfony\Component\Console\Style\SymfonyStyle;

#[AsCommand(
    name: 'app:purge-access-requests',
    description: 'Delete access requests (K9, personal data) older than --older-than',
)]
final class PurgeAccessRequestsCommand extends Command
{
    public function __construct(private readonly AccessRequestRepository $repository)
    {
        parent::__construct();
    }

    protected function configure(): void
    {
        $this->addOption('older-than', null, InputOption::VALUE_REQUIRED, 'Retention, e.g. "90 days"', '90 days');
    }

    protected function execute(InputInterface $input, OutputInterface $output): int
    {
        $io        = new SymfonyStyle($input, $output);
        $retention = (string) $input->getOption('older-than');

        try {
            $before = (new \DateTimeImmutable())->modify('-' . $retention);
        } catch (\DateMalformedStringException) {
            $io->error(sprintf('Invalid --older-than value "%s".', $retention));

            return Command::INVALID;
        }

        $io->success(sprintf('Deleted %d access requests.', $this->repository->purgeOlderThan($before)));

        return Command::SUCCESS;
    }
}
