<?php

declare(strict_types=1);

namespace App\Tracking;

use App\Ai\AiProvider;
use App\Ai\Crypto\AiKeyCipher;
use App\Entity\AiIntegration;
use App\Tracking\Provider\ProviderException;
use App\Tracking\Provider\SearchOutcome;
use App\Tracking\Provider\SearchProvider;
use App\Tracking\Provider\SearchRequest;
use Psr\Log\LoggerInterface;
use Symfony\Component\DependencyInjection\Attribute\AutowireIterator;

/**
 * Executes one booked run in the tracking worker: tries the keys of the instance in their order, each at most once,
 * until one answers. No retries and no loop (SR-T09). Logs codes only, never filters, results or vendor messages
 * (SR-T17, SR-T22).
 */
final class TrackingRunner
{
    /** @var array<string, SearchProvider> */
    private array $providers = [];

    /** @param iterable<SearchProvider> $providers */
    public function __construct(
        #[AutowireIterator('app.tracking_provider')]
        iterable $providers,
        private readonly TrackingStore $store,
        private readonly ProviderDirectory $directory,
        private readonly TrackingConfig $config,
        private readonly AiKeyCipher $cipher,
        private readonly LoggerInterface $logger,
    ) {
        foreach ($providers as $provider) {
            $this->providers[$provider->provider()->value] = $provider;
        }
    }

    public function execute(string $runId): void
    {
        if (!$this->store->claimRun($runId)) {
            return;
        }
        $run = $this->store->runForWorker($runId);
        if ($run === null) {
            return;
        }
        $instanceId = (string) $run['instance_id'];
        $topicId = (string) $run['topic_id'];
        try {
            $this->perform($instanceId, $topicId, $runId);
        } catch (\Throwable $e) {
            // The class name only: a message could carry data of the request.
            $this->logger->error('tracking.run_crashed', ['run_id' => $runId, 'exception' => $e::class]);
            $this->store->settle($instanceId, $runId, $this->reserved($instanceId, $runId));
            $this->store->finishRun($instanceId, $runId, ['status' => 'failed', 'error_code' => 'internal_error']);
            $this->store->topicFinished($instanceId, $topicId, false, null);
        }
    }

    /** SR-T12: runs that never finished are failed, charged with their reservation and NOT started again. */
    public function sweep(): void
    {
        foreach ($this->store->staleRuns() as $run) {
            $instanceId = (string) $run['instance_id'];
            $this->store->settle($instanceId, (string) $run['id'], (int) $run['reserved_micro']);
            $this->store->finishRun($instanceId, (string) $run['id'], ['status' => 'failed', 'error_code' => 'interrupted']);
            $this->store->topicFinished($instanceId, (string) $run['topic_id'], false, null);
        }
    }

    private function reserved(string $instanceId, string $runId): int
    {
        return (int) ($this->store->run($instanceId, $runId)['reserved_micro'] ?? 0);
    }

    private function perform(string $instanceId, string $topicId, string $runId): void
    {
        $topic = $this->store->topic($instanceId, $topicId);
        if ($topic === null || !$this->config->enabled) {
            $this->store->finishRun($instanceId, $runId, ['status' => 'failed', 'error_code' => $topic === null ? 'topic_deleted' : 'tracking_disabled']);

            return;
        }
        /** @var array<string, mixed> $filters */
        $filters = json_decode((string) $topic['filters'], true, 16, JSON_THROW_ON_ERROR);
        $request = new SearchRequest((string) $topic['type'], $filters, substr(TrackingStore::now(), 0, 10));
        $deadline = microtime(true) + TrackingConfig::RUN_DEADLINE_SECONDS;

        $attempts = [];
        foreach ($this->directory->chain($instanceId) as $entry) {
            $provider = $entry['provider'];
            $integration = $entry['integration'];
            if ($integration === null || $entry['state'] === 'disabled') {
                continue;
            }
            if ($entry['state'] !== 'ready' || microtime(true) >= $deadline - 1) {
                $attempts[] = ['provider' => $provider->value, 'outcome' => $entry['state'] === 'ready' ? 'timeout' : $entry['state']];
                continue;
            }
            $model = (string) $entry['model'];
            if ($entry['paid'] && !$this->store->reserve($instanceId, $runId, $entry['price'], $this->directory->monthlyLimitMicro($instanceId))) {
                $attempts[] = ['provider' => $provider->value, 'outcome' => 'budget'];
                continue;
            }
            // The free providers also have a call quota, billed or not.
            if (!$provider->isPaid()) {
                $quota = $this->config->quota($provider);
                if (!$this->store->consumeCall($instanceId, $provider->value, $quota['day'] ?? null, $quota['month'] ?? null)) {
                    $this->store->settle($instanceId, $runId, 0);
                    $attempts[] = ['provider' => $provider->value, 'outcome' => 'quota_used'];
                    continue;
                }
            }

            try {
                $outcome = $this->call($instanceId, $integration, $model, $request, $deadline);
            } catch (ProviderException $e) {
                $this->store->settle($instanceId, $runId, $e->maybeBilled ? $this->reserved($instanceId, $runId) : 0);
                $this->block($instanceId, $provider, $e);
                $attempts[] = ['provider' => $provider->value, 'outcome' => $e->reason];
                $this->logger->warning('tracking.provider_failed', ['run_id' => $runId, 'provider' => $provider->value, 'reason' => $e->reason]);
                continue;
            }
            // A billed search key reports no price: the flat price booked before the call is the cost.
            $cost = $provider->isPaid() ? $outcome->costMicro : null;
            $this->store->settle($instanceId, $runId, $cost ?? $this->reserved($instanceId, $runId));
            $attempts[] = ['provider' => $provider->value, 'outcome' => 'ok'];
            $this->succeed($instanceId, $topicId, $runId, $provider, $model, $filters, $outcome, $attempts);

            return;
        }

        $reasons = array_column($attempts, 'outcome');
        $pause = $reasons !== [] && array_diff($reasons, [ProviderException::AUTH]) === [] ? 'provider_auth' : null;
        $this->store->finishRun($instanceId, $runId, [
            'status' => 'failed',
            'error_code' => $reasons === [] ? 'no_provider' : 'all_providers_exhausted',
            'attempts' => json_encode($attempts, JSON_THROW_ON_ERROR),
        ]);
        $this->store->topicFinished($instanceId, $topicId, false, $pause);
    }

    /**
     * @param array<string, mixed>                          $filters
     * @param list<array{provider: string, outcome: string}> $attempts
     */
    private function succeed(string $instanceId, string $topicId, string $runId, AiProvider $provider, string $model, array $filters, SearchOutcome $outcome, array $attempts): void
    {
        $filtered = ResultFilter::apply($outcome->candidates, $filters);
        // The topic may have been deleted while the search ran.
        $items = $this->store->topic($instanceId, $topicId) === null ? [] : $filtered['items'];
        $new = $this->store->saveResults($instanceId, $topicId, $runId, $provider->value, $items);
        $this->store->finishRun($instanceId, $runId, [
            'status' => 'succeeded',
            'provider' => $provider->value,
            'model' => $model === '' ? null : $model,
            'attempts' => json_encode($attempts, JSON_THROW_ON_ERROR),
            'found_count' => count($items),
            'new_count' => $new,
            'rejected_count' => $filtered['rejected'] + $outcome->rejected,
            'suggestions_html' => $outcome->suggestionsHtml,
        ]);
        $this->store->topicFinished($instanceId, $topicId, true, null);
    }

    /** SR-T17: the key exists in plain text only for the duration of the call. */
    private function call(string $instanceId, AiIntegration $integration, string $model, SearchRequest $request, float $deadline): SearchOutcome
    {
        $provider = $integration->getProvider();
        try {
            $key = $this->cipher->decrypt($integration->getApiKeyEncrypted(), $instanceId, $provider);
        } catch (\RuntimeException) {
            throw new ProviderException(ProviderException::AUTH);
        }
        try {
            return $this->providers[$provider->value]->search($key, $model, $request, $deadline);
        } finally {
            sodium_memzero($key);
        }
    }

    private function block(string $instanceId, AiProvider $provider, ProviderException $e): void
    {
        $retry = $e->retryAfterSeconds;
        $until = match ($e->reason) {
            ProviderException::AUTH => TrackingStore::now('+24 hours'),
            // Gemini counts per day in Pacific time; the others per month.
            ProviderException::QUOTA => $provider === AiProvider::Gemini
                ? (new \DateTimeImmutable('tomorrow', new \DateTimeZone('America/Los_Angeles')))->setTimezone(new \DateTimeZone('UTC'))->format('Y-m-d H:i:s')
                : TrackingStore::now('+24 hours'),
            ProviderException::RATE_LIMITED => TrackingStore::now('+' . max(60, min(86400, $retry ?? 3600)) . ' seconds'),
            ProviderException::REJECTED => TrackingStore::now('+24 hours'),
            ProviderException::UNAVAILABLE, ProviderException::TIMEOUT => TrackingStore::now('+15 minutes'),
            default => null,
        };
        if ($until !== null) {
            $this->store->block($instanceId, $provider->value, $e->reason, $until);
        }
    }
}
