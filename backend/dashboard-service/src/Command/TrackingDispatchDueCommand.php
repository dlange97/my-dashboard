<?php

declare(strict_types=1);

namespace App\Command;

use App\Tracking\RunBooking;
use App\Tracking\TrackingException;
use App\Tracking\TrackingRunner;
use App\Tracking\TrackingStore;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Input\InputInterface;
use Symfony\Component\Console\Output\OutputInterface;

/** Every 15 minutes (scheduler, which has no encryption key): sweep stuck runs and book the due ones. */
#[AsCommand(name: 'app:tracking:dispatch-due', description: 'Books the scheduled tracking checks that are due.')]
final class TrackingDispatchDueCommand extends Command
{
    public function __construct(
        private readonly TrackingStore $store,
        private readonly RunBooking $booking,
        private readonly TrackingRunner $runner,
    ) {
        parent::__construct();
    }

    protected function execute(InputInterface $input, OutputInterface $output): int
    {
        $this->runner->sweep();
        $booked = 0;
        foreach ($this->store->dueTopics() as $topic) {
            // From now, not from the old time: a long outage gives one run, not a series.
            $next = TrackingStore::now($topic['schedule'] === 'daily' ? '+24 hours' : '+7 days');
            if (!$this->store->claimSchedule($topic['instance_id'], $topic['id'], $topic['next_run_at'], $next)) {
                continue;
            }
            try {
                $this->booking->book($topic['instance_id'], $topic['id'], 'scheduled', null);
                ++$booked;
            } catch (TrackingException $e) {
                if (in_array($e->errorCode, RunBooking::RETRY_NEXT_DAY, true)) {
                    $this->store->retrySchedule($topic['instance_id'], $topic['id'], $next, TrackingStore::now('+24 hours'));
                }
                $output->writeln(sprintf('Topic %s skipped: %s', $topic['id'], $e->errorCode));
            }
        }
        $output->writeln(sprintf('Booked %d check(s).', $booked));

        return Command::SUCCESS;
    }
}
