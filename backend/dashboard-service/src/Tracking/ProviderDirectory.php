<?php

declare(strict_types=1);

namespace App\Tracking;

use App\Ai\AiProvider;
use App\Entity\AiIntegration;
use App\Repository\AiIntegrationRepository;

/**
 * The keys of an instance in the order they are tried, each with its state. Never touches a key itself.
 * State: ready | no_key | disabled | model_not_allowed | blocked | quota_used | budget.
 */
final class ProviderDirectory
{
    public function __construct(
        private readonly AiIntegrationRepository $integrations,
        private readonly TrackingStore $store,
        private readonly TrackingConfig $config,
    ) {
    }

    /** @return list<string> the stored order, completed with providers it does not name */
    public function order(string $instanceId): array
    {
        $order = array_values(array_intersect($this->store->settings($instanceId)['order'] ?? [], TrackingConfig::DEFAULT_ORDER));

        return array_values(array_unique([...$order, ...TrackingConfig::DEFAULT_ORDER]));
    }

    public function monthlyLimitMicro(string $instanceId): int
    {
        return min($this->store->settings($instanceId)['limit'] ?? TrackingConfig::DEFAULT_MONTHLY_LIMIT_MICRO, $this->config->maxMonthlyMicro());
    }

    /** @return list<string> free providers whose calls are charged against the monthly limit */
    public function billed(string $instanceId): array
    {
        return array_values(array_unique([...TrackingConfig::ALWAYS_BILLED, ...$this->store->settings($instanceId)['billed']]));
    }

    /**
     * paid = charged against the monthly limit; price = what is booked before a call of a paid key (micro USD).
     *
     * @return list<array{provider: AiProvider, integration: AiIntegration|null, state: string, reason: string|null, retryAt: string|null, model: string|null, paid: bool, price: int}>
     */
    public function chain(string $instanceId): array
    {
        $byProvider = [];
        foreach ($this->integrations->findAllForInstance($instanceId) as $integration) {
            $byProvider[$integration->getProvider()->value] = $integration;
        }
        $states = $this->store->providerStates($instanceId);
        $budget = $this->store->budget($instanceId);
        $limit = $this->monthlyLimitMicro($instanceId);
        $today = substr(TrackingStore::now(), 0, 10);
        $month = TrackingStore::month();

        $billed = $this->billed($instanceId);

        $chain = [];
        foreach ($this->order($instanceId) as $name) {
            $provider = AiProvider::from($name);
            $integration = $byProvider[$name] ?? null;
            $row = $states[$name] ?? null;
            $entry = ['provider' => $provider, 'integration' => $integration, 'state' => 'ready', 'reason' => null, 'retryAt' => null, 'model' => null, 'paid' => $provider->isPaid() || in_array($name, $billed, true), 'price' => 0];
            if ($integration === null) {
                $entry['state'] = 'no_key';
                $chain[] = $entry;
                continue;
            }
            $entry['model'] = $this->config->model($provider, $integration->getModel());
            $quota = $this->config->quota($provider);
            if ($entry['paid']) {
                $entry['price'] = $provider->isPaid()
                    ? $this->config->reservationMicro($provider, (string) $entry['model'])
                    : TrackingConfig::BILLED_CALL_MICRO[$name];
            }
            // A block ends by time, or when the key or model was changed after it.
            $blocked = is_string($row['blocked_until'] ?? null) && $row['blocked_until'] > TrackingStore::now()
                && $row['updated_at'] >= $integration->getUpdatedAt()->setTimezone(new \DateTimeZone('UTC'))->format('Y-m-d H:i:s');

            if (!$integration->isEnabled()) {
                $entry['state'] = 'disabled';
            } elseif ($entry['model'] === null) {
                $entry['state'] = 'model_not_allowed';
            } elseif ($blocked) {
                $entry['state'] = 'blocked';
                $entry['reason'] = (string) $row['reason'];
                $entry['retryAt'] = TrackingStore::atom($row['blocked_until']);
            } elseif (isset($quota['day'], $row['day']) && $row['day'] === $today && (int) $row['day_count'] >= $quota['day']) {
                $entry['state'] = 'quota_used';
                $entry['retryAt'] = TrackingStore::atom(TrackingStore::now('tomorrow'));
            } elseif (isset($quota['month'], $row['month']) && $row['month'] === $month && (int) $row['month_count'] >= $quota['month']) {
                $entry['state'] = 'quota_used';
                $entry['retryAt'] = TrackingStore::atom(TrackingStore::now('first day of next month midnight'));
            } elseif ($entry['paid'] && $budget['reserved'] + $budget['spent'] + $entry['price'] > $limit) {
                $entry['state'] = 'budget';
                $entry['retryAt'] = TrackingStore::atom(TrackingStore::now('first day of next month midnight'));
            }
            $chain[] = $entry;
        }

        return $chain;
    }

    /**
     * For the API: status only. People who manage neither tracking nor the keys learn whether a key is ready, not why it is
     * not (reported as `blocked`), and no used calls (SR-ZB16, SR-ZB17).
     *
     * @return list<array<string, mixed>>
     */
    public function view(string $instanceId, bool $detailed): array
    {
        $states = $detailed ? $this->store->providerStates($instanceId) : [];

        return array_map(fn (array $e): array => [
            'provider' => $e['provider']->value,
            'label' => $e['provider']->label(),
            'paid' => $e['paid'],
            'billable' => !$e['provider']->isPaid() && !in_array($e['provider']->value, TrackingConfig::ALWAYS_BILLED, true),
            'configured' => $e['integration'] !== null,
            'enabled' => $e['integration']?->isEnabled() ?? false,
            'state' => $detailed || in_array($e['state'], ['ready', 'no_key'], true) ? $e['state'] : 'blocked',
            'reason' => $detailed ? $e['reason'] : null,
            'retryAt' => $detailed ? $e['retryAt'] : null,
            'quota' => $detailed && $e['integration'] !== null ? $this->quota($e['provider'], $states[$e['provider']->value] ?? []) : null,
        ], $this->chain($instanceId));
    }

    /**
     * @param array<string, mixed> $row stored counter; one of an earlier day or month counts as 0 (SR-ZB18)
     *
     * @return array{used: int, limit: int, period: string, resetsAt: string|null}|null
     */
    private function quota(AiProvider $provider, array $row): ?array
    {
        $quota = $this->config->quota($provider);
        if (isset($quota['day'])) {
            $used = ($row['day'] ?? null) === substr(TrackingStore::now(), 0, 10) ? (int) $row['day_count'] : 0;

            return ['used' => $used, 'limit' => $quota['day'], 'period' => 'day', 'resetsAt' => TrackingStore::atom(TrackingStore::now('tomorrow'))];
        }
        if (isset($quota['month'])) {
            $used = ($row['month'] ?? null) === TrackingStore::month() ? (int) $row['month_count'] : 0;

            return ['used' => $used, 'limit' => $quota['month'], 'period' => 'month', 'resetsAt' => TrackingStore::atom(TrackingStore::now('first day of next month midnight'))];
        }

        return null;
    }
}
