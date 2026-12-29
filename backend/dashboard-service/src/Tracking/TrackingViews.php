<?php

declare(strict_types=1);

namespace App\Tracking;

/** White lists of what the API returns: never the key, the raw answer of a provider or internal columns. */
final class TrackingViews
{
    private const ERROR_CODES = ['topic_deleted', 'tracking_disabled', 'no_provider', 'all_providers_exhausted', 'interrupted', 'internal_error'];
    private const OUTCOMES = ['ok', 'no_key', 'disabled', 'model_not_allowed', 'blocked', 'quota_used', 'budget', 'auth', 'quota', 'rate_limited', 'unavailable', 'timeout', 'rejected', 'no_result'];

    /**
     * @param array<string, mixed>      $row
     * @param array<string, mixed>|null $lastRun
     * @param bool                      $detailed see run()
     *
     * @return array<string, mixed>
     */
    public static function topic(array $row, ?array $lastRun, bool $detailed): array
    {
        return [
            'id' => $row['id'],
            'type' => $row['type'],
            'name' => $row['name'],
            'filters' => json_decode((string) $row['filters'], true),
            'schedule' => $row['schedule'],
            'pausedReason' => $row['paused_reason'],
            'nextRunAt' => TrackingStore::atom($row['next_run_at']),
            'lastRunAt' => TrackingStore::atom($row['last_run_at']),
            'version' => (int) $row['version'],
            'newCount' => (int) $row['new_count'],
            'priceChangeCount' => (int) $row['price_change_count'],
            'lastRun' => $lastRun === null ? null : self::run($lastRun, $detailed),
        ];
    }

    /**
     * @param array<string, mixed> $row
     * @param bool                 $detailed for people who manage tracking or the keys; the others do not learn why a key
     *                                       failed or what a check cost (SR-ZB16)
     *
     * @return array<string, mixed>
     */
    public static function run(array $row, bool $detailed): array
    {
        return [
            'id' => $row['id'],
            'topicId' => $row['topic_id'],
            'status' => $row['status'],
            'errorCode' => $row['error_code'] === null || in_array($row['error_code'], self::ERROR_CODES, true) ? $row['error_code'] : 'internal_error',
            'provider' => $row['provider'],
            'attempts' => self::attempts($row['attempts'], $detailed),
            'foundCount' => (int) $row['found_count'],
            'newCount' => (int) $row['new_count'],
            'rejectedCount' => (int) $row['rejected_count'],
            'costUsd' => $detailed ? (int) $row['cost_micro'] / 1_000_000 : 0,
            'searchSuggestionsHtml' => $row['suggestions_html'],
            'createdAt' => TrackingStore::atom($row['created_at']),
            'finishedAt' => TrackingStore::atom($row['finished_at']),
        ];
    }

    /**
     * An entry of the history: never who started it.
     *
     * @param array<string, mixed> $row
     *
     * @return array<string, mixed>
     */
    public static function historyRun(array $row, bool $detailed): array
    {
        $view = self::run($row, $detailed);
        unset($view['searchSuggestionsHtml']);

        return array_replace($view, [
            'costUsd' => $detailed ? $view['costUsd'] : null,
            'trigger' => $row['trigger_type'] === 'scheduled' ? 'scheduled' : 'manual',
            'startedAt' => TrackingStore::atom($row['started_at']),
        ]);
    }

    /** @return list<array{provider: string, outcome: string}> */
    private static function attempts(mixed $json, bool $detailed): array
    {
        $out = [];
        /** @var list<array{provider: string, outcome: string}> $attempts */
        $attempts = json_decode((string) $json, true) ?? [];
        foreach ($attempts as ['provider' => $provider, 'outcome' => $outcome]) {
            if (!$detailed) {
                $outcome = $outcome === 'ok' ? 'ok' : 'failed';
            } elseif (!in_array($outcome, self::OUTCOMES, true)) {
                $outcome = 'no_result';
            }
            $out[] = ['provider' => $provider, 'outcome' => $outcome];
        }

        return $out;
    }

    /**
     * @param array<string, mixed> $row
     *
     * @return array<string, mixed>
     */
    public static function result(array $row): array
    {
        return [
            'id' => $row['id'],
            'url' => $row['url'],
            'domain' => $row['domain'],
            'title' => $row['title'],
            'kind' => $row['kind'],
            'price' => $row['price'] === null ? null : (float) $row['price'],
            'currency' => $row['currency'],
            'areaM2' => $row['area_m2'] === null ? null : (float) $row['area_m2'],
            'rooms' => $row['rooms'] === null ? null : (int) $row['rooms'],
            'location' => $row['location'],
            'publishedAt' => $row['published_at'],
            'provider' => $row['provider'],
            'state' => $row['state'],
            'isNew' => (bool) $row['is_new'],
            'firstSeenAt' => TrackingStore::atom($row['first_seen_at']),
            'lastSeenAt' => TrackingStore::atom($row['last_seen_at']),
            'previousPrice' => $row['previous_price'] === null ? null : (float) $row['previous_price'],
            'priceChangedAt' => TrackingStore::atom($row['price_changed_at']),
            'priceTrackable' => parse_url((string) $row['url'], PHP_URL_HOST) !== ResultFilter::REDIRECT_HOST,
            'status' => $row['status'],
            'note' => $row['note'],
            'annotatedAt' => TrackingStore::atom($row['annotated_at']),
            'annotationVersion' => (int) $row['annotation_version'],
        ];
    }

    /**
     * @param array<string, mixed> $row
     *
     * @return array<string, mixed>
     */
    public static function pricePoint(array $row): array
    {
        return [
            'price' => (float) $row['price'],
            'currency' => $row['currency'],
            'provider' => $row['provider'],
            'seenAt' => TrackingStore::atom($row['seen_at']),
        ];
    }
}
