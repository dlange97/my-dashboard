<?php

declare(strict_types=1);

namespace App\Tracking;

use App\Ai\AiProvider;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

/**
 * Operator settings of tracking: the switch (SR-T14), the money ceiling, the model allow-list with prices and the
 * call quotas of the free providers. Prices and model names: vendor documentation of 2026-12, see services.yaml.
 */
final readonly class TrackingConfig
{
    public const DEFAULT_ORDER = ['gemini', 'tavily', 'exa', 'brave', 'openai', 'anthropic'];
    public const DEFAULT_MONTHLY_LIMIT_MICRO = 10_000_000;
    public const MAX_TOPICS = 10;
    public const MAX_MANUAL_RUNS_PER_USER_DAY = 10;
    public const MAX_RUNS_PER_INSTANCE_DAY = 30;
    public const MAX_SEARCHES = 5;
    public const MAX_OUTPUT_TOKENS = 4000;
    public const MAX_CONTINUATIONS = 2;
    public const RUN_DEADLINE_SECONDS = 180;
    public const MAX_ITEMS = 20;
    public const PAUSE_AFTER_FAILURES = 3;
    public const MAX_PRICE_POINTS = 50;
    public const MAX_NOTE_LENGTH = 1000;
    public const RESULT_STATUSES = ['to_view', 'contacted', 'viewed', 'rejected'];

    /**
     * What one call of a key on a billed account is charged against the monthly limit (micro USD, rounded up from the
     * vendor prices: Gemini tokens of one flash-lite answer, Tavily 0.008/credit, Exa and Brave per request).
     */
    public const BILLED_CALL_MICRO = ['gemini' => 10_000, 'tavily' => 10_000, 'exa' => 20_000, 'brave' => 10_000];
    /** Brave has no plan without a payment card: always billed. The others only when the administrator says so. */
    public const ALWAYS_BILLED = ['brave'];

    /**
     * @param array<string, array<string, array{input: float, output: float, reserve: float}|array{}>> $models  provider => model => prices (USD per MTok / per run)
     * @param array<string, string>                                                                   $defaultModels
     * @param array<string, array{day?: int, month?: int}>                                             $quotas  calls of the free providers
     */
    public function __construct(
        #[Autowire('%env(bool:TRACKING_ENABLED)%')]
        public bool $enabled,
        #[Autowire('%env(float:TRACKING_MAX_MONTHLY_USD)%')]
        private float $maxMonthlyUsd,
        #[Autowire('%tracking.models%')]
        private array $models,
        #[Autowire('%tracking.default_models%')]
        private array $defaultModels,
        #[Autowire('%tracking.quotas%')]
        private array $quotas,
    ) {
    }

    public function maxMonthlyMicro(): int
    {
        return (int) round($this->maxMonthlyUsd * 1_000_000);
    }

    /** The model to use: the one of the integration when it is allow-listed, null = not allowed (SR-T14). */
    public function model(AiProvider $provider, ?string $configured): ?string
    {
        $allowed = $this->models[$provider->value] ?? [];
        if ($allowed === []) {
            return ''; // search APIs have no model
        }
        $model = $configured ?? ($this->defaultModels[$provider->value] ?? '');

        return isset($allowed[$model]) ? $model : null;
    }

    /** Worst case of one run of a paid model, booked before the call (SR-T11). */
    public function reservationMicro(AiProvider $provider, string $model): int
    {
        return (int) round(($this->models[$provider->value][$model]['reserve'] ?? 1.0) * 1_000_000);
    }

    /** Price of the reported usage; web search itself is 10 USD per 1000 calls at both paid vendors. */
    public function costMicro(AiProvider $provider, string $model, int $inputTokens, int $outputTokens, int $searches): int
    {
        $price = $this->models[$provider->value][$model] ?? [];

        // tokens * USD per MTok = micro USD
        return (int) ceil($inputTokens * ($price['input'] ?? 10.0) + $outputTokens * ($price['output'] ?? 50.0) + $searches * 10_000);
    }

    /** @return array{day?: int, month?: int} */
    public function quota(AiProvider $provider): array
    {
        return $this->quotas[$provider->value] ?? [];
    }
}
