<?php

declare(strict_types=1);

namespace App\Tracking;

/** White lists of what the API returns: never the key, the raw answer of a provider or internal columns. */
final class TrackingViews
{
    /**
     * @param array<string, mixed>      $row
     * @param array<string, mixed>|null $lastRun
     *
     * @return array<string, mixed>
     */
    public static function topic(array $row, int $newCount, ?array $lastRun): array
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
            'newCount' => $newCount,
            'lastRun' => $lastRun === null ? null : self::run($lastRun),
        ];
    }

    /**
     * @param array<string, mixed> $row
     *
     * @return array<string, mixed>
     */
    public static function run(array $row): array
    {
        return [
            'id' => $row['id'],
            'topicId' => $row['topic_id'],
            'status' => $row['status'],
            'errorCode' => $row['error_code'],
            'provider' => $row['provider'],
            'attempts' => json_decode((string) ($row['attempts'] ?? ''), true) ?? [],
            'foundCount' => (int) $row['found_count'],
            'newCount' => (int) $row['new_count'],
            'rejectedCount' => (int) $row['rejected_count'],
            'costUsd' => (int) $row['cost_micro'] / 1_000_000,
            'searchSuggestionsHtml' => $row['suggestions_html'],
            'createdAt' => TrackingStore::atom($row['created_at']),
            'finishedAt' => TrackingStore::atom($row['finished_at']),
        ];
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
        ];
    }
}
