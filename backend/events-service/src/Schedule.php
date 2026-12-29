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
 * Maintenance jobs of events-service (W5). Consumed by `messenger:consume scheduler_default`
 * (events-scheduler container). The lock keeps a job from running twice when several replicas consume
 * the schedule; the cache makes the schedule catch up the last run missed during a restart.
 */
#[AsSchedule('default')]
final readonly class Schedule implements ScheduleProviderInterface
{
    public const JOBS = [
        // Trash older than 30 days (K6).
        'app:purge-trash --older-than=30d' => '03:20',
        // G1 (GEO-P17): geocoding result cache stays bounded.
        'app:geocoding:prune-cache' => '03:40',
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
