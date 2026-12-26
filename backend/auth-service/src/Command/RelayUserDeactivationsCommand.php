<?php

declare(strict_types=1);

namespace App\Command;

use App\Service\UserDeactivationRelay;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Input\InputInterface;
use Symfony\Component\Console\Output\OutputInterface;

/**
 * K33 / L2-04: retries the UserDeactivated rows left in the outbox by a broker outage. Run by auth-scheduler every
 * 30 s (App\Schedule); also safe to run by hand (docs/deploy.md 9, K33). Always exits 0: a failure is already logged
 * as `user_deactivated_publish_failed`, and a failing scheduled command would only add retries of the schedule.
 */
#[AsCommand(
    name: 'app:relay-user-deactivations',
    description: 'Publish UserDeactivated events left in the outbox (K33, broker outage)',
)]
final class RelayUserDeactivationsCommand extends Command
{
    public function __construct(private readonly UserDeactivationRelay $relay)
    {
        parent::__construct();
    }

    protected function execute(InputInterface $input, OutputInterface $output): int
    {
        $result = $this->relay->relayDue();
        $output->writeln(sprintf(
            'sent=%d failed=%d pending=%d oldest_age_s=%d',
            $result['sent'],
            $result['failed'],
            $result['pending'],
            $result['oldestAgeSeconds'],
        ));

        return Command::SUCCESS;
    }
}
