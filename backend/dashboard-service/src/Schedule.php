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
 * Maintenance jobs of dashboard-service (W5). Consumed by `messenger:consume scheduler_default`
 * (dashboard-scheduler container). The lock keeps a job from running twice when several replicas consume
 * the schedule; the cache makes the schedule catch up the last run missed during a restart.
 */
#[AsSchedule('default')]
final readonly class Schedule implements ScheduleProviderInterface
{
    public const JOBS = [
        // Trash older than 30 days (K6).
        'app:purge-trash --older-than=30d' => '03:15',
        // W9: AI integration audit trail, retention 12 months (SR-11).
        'app:ai-audit:purge --months=12' => '03:30',
        // C-backend: checklist trash (30 days) and change log / sync idempotency (90 days, SR-C17).
        'app:checklists:purge --older-than=30d --retention-days=90' => '03:45',
        // Tracking retention.
        'app:tracking:purge' => '04:00',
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

        // Tracking: due checks are booked every 15 minutes; the next run of a topic is moved in the database first.
        $schedule->add(RecurringMessage::every('15 minutes', new RunCommandMessage('app:tracking:dispatch-due')));

        return $schedule;
    }
}
