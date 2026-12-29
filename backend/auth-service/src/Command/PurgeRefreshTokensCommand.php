<?php

declare(strict_types=1);

namespace App\Command;

use App\Repository\RefreshTokenRepository;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Input\InputInterface;
use Symfony\Component\Console\Input\InputOption;
use Symfony\Component\Console\Output\OutputInterface;
use Symfony\Component\Console\Style\SymfonyStyle;

#[AsCommand(
    name: 'app:purge-refresh-tokens',
    description: 'Delete refresh tokens that expired or were revoked more than --older-than ago',
)]
final class PurgeRefreshTokensCommand extends Command
{
    public function __construct(private readonly RefreshTokenRepository $repository)
    {
        parent::__construct();
    }

    protected function configure(): void
    {
        $this->addOption('older-than', null, InputOption::VALUE_REQUIRED, 'Retention, e.g. "7 days"', '7 days');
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

        $io->success(sprintf('Deleted %d refresh tokens.', $this->repository->purge($before)));

        return Command::SUCCESS;
    }
}
