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
 * Maintenance jobs of notification-service (W5). Consumed by `messenger:consume scheduler_default`
 * (notification-worker container). The lock keeps a job from running twice when several replicas consume
 * the schedule; the cache makes the schedule catch up the last run missed during a restart.
 */
#[AsSchedule('default')]
final readonly class Schedule implements ScheduleProviderInterface
{
    public const JOBS = [
        // Idempotency markers of consumed events older than 90 days (K5).
        'app:purge-processed-messages --older-than=90d' => '03:40',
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

        return $schedule;
    }
}
