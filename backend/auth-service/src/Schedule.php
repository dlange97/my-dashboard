<?php

declare(strict_types=1);

namespace App;

use Symfony\Component\Console\Messenger\RunCommandMessage;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Scheduler\Attribute\AsSchedule;
use Symfony\Component\Scheduler\RecurringMessage;
use Symfony\Component\Scheduler\Schedule as SymfonySchedule;
use Symfony\Component\Scheduler\ScheduleProviderInterface;
use Symfony\Contracts\Cache\CacheInterface;

/**
 * Maintenance jobs of auth-service (W5). Consumed by `messenger:consume scheduler_default`
 * (auth-scheduler container). The lock keeps a job from running twice when several replicas consume
 * the schedule; the cache makes the schedule catch up the last run missed during a restart.
 */
#[AsSchedule('default')]
final readonly class Schedule implements ScheduleProviderInterface
{
    public const JOBS = [
        // Expired and rotated refresh tokens (K1).
        'app:purge-refresh-tokens --older-than="7 days"' => '03:30',
        // Access requests (K9): personal data of people without an account.
        'app:purge-access-requests --older-than="90 days"' => '03:40',
    ];

    /** K33 / L2-04: UserDeactivated left in the outbox by a broker outage (UserDeactivationRelay). */
    public const FREQUENT_JOBS = [
        // Every 30 s, not faster: each run is three messenger INFO lines (prod logs messenger at info).
        'app:relay-user-deactivations' => '30 seconds',
    ];

    public function __construct(
        private CacheInterface $cache,
        private LockFactory $lockFactory,
    ) {
    }

    public function getSchedule(): SymfonySchedule
    {
        $schedule = (new SymfonySchedule())
            ->stateful($this->cache)
            ->processOnlyLastMissedRun(true)
            ->lock($this->lockFactory->createLock('scheduler_default'));

        foreach (self::JOBS as $command => $at) {
            $schedule->add(RecurringMessage::every('1 day', new RunCommandMessage($command), from: $at));
        }
        foreach (self::FREQUENT_JOBS as $command => $every) {
            $schedule->add(RecurringMessage::every($every, new RunCommandMessage($command)));
        }

        return $schedule;
    }
}
