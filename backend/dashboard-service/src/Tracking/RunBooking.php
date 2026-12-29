<?php

declare(strict_types=1);

namespace App\Tracking;

use App\Message\TrackingRunRequested;
use Doctrine\DBAL\Exception\UniqueConstraintViolationException;
use Symfony\Component\Messenger\MessageBusInterface;

/**
 * SR-T07: the only way a run comes to be (button and scheduler). The permission is checked by the caller; the daily
 * limits, a usable key and "one active run per topic" are checked here under the instance lock. The money is booked
 * by the worker, atomically, right before each paid call.
 */
final class RunBooking
{
    /** Refusals before anything was booked or paid: the scheduler may try again after a day (SR-ZB24). */
    public const RETRY_NEXT_DAY = ['tracking_disabled', 'tracking_ai_not_configured', 'tracking_budget_exceeded', 'tracking_providers_exhausted', 'tracking_rate_limited'];

    public function __construct(
        private readonly TrackingStore $store,
        private readonly ProviderDirectory $providers,
        private readonly TrackingConfig $config,
        private readonly MessageBusInterface $bus,
    ) {
    }

    /** @return string run id */
    public function book(string $instanceId, string $topicId, string $trigger, ?string $userId): string
    {
        if (!$this->config->enabled) {
            throw new TrackingException(409, 'tracking_disabled', 'Tracking is switched off on this server (TRACKING_ENABLED).');
        }
        try {
            $runId = $this->store->transactional(function () use ($instanceId, $topicId, $trigger, $userId): string {
                $this->store->lockInstance($instanceId);
                if ($this->store->topic($instanceId, $topicId) === null) {
                    throw TrackingException::notFound();
                }
                if ($this->store->hasActiveRun($instanceId, $topicId)) {
                    throw new TrackingException(409, 'tracking_run_in_progress', 'This topic is already being checked.');
                }
                $since = TrackingStore::now('today');
                if (
                    $this->store->runsSince($instanceId, $since) >= TrackingConfig::MAX_RUNS_PER_INSTANCE_DAY
                    || ($trigger === 'manual' && $userId !== null && $this->store->runsSince($instanceId, $since, $userId) >= TrackingConfig::MAX_MANUAL_RUNS_PER_USER_DAY)
                ) {
                    throw new TrackingException(429, 'tracking_rate_limited', 'The daily limit of checks was reached.');
                }
                $this->assertUsableKey($instanceId);

                return $this->store->insertRun($instanceId, $topicId, $trigger, $userId);
            });
        } catch (UniqueConstraintViolationException) {
            throw new TrackingException(409, 'tracking_run_in_progress', 'This topic is already being checked.');
        }
        $this->bus->dispatch(new TrackingRunRequested($runId));

        return $runId;
    }

    private function assertUsableKey(string $instanceId): void
    {
        $states = array_column($this->providers->chain($instanceId), 'state');
        if (in_array('ready', $states, true)) {
            return;
        }
        if (array_diff($states, ['no_key', 'disabled', 'model_not_allowed']) === []) {
            throw new TrackingException(409, 'tracking_ai_not_configured', 'No usable key is configured in the AI integrations.');
        }
        if (in_array('budget', $states, true) && !in_array('blocked', $states, true) && !in_array('quota_used', $states, true)) {
            throw new TrackingException(429, 'tracking_budget_exceeded', 'The monthly spending limit is used up.');
        }
        throw new TrackingException(429, 'tracking_providers_exhausted', 'All keys have reached their limits for now.');
    }
}
