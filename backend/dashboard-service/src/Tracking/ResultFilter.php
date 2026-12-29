<?php

declare(strict_types=1);

namespace App\Tracking;

use App\Tracking\Provider\Candidate;

/**
 * Server-side check of what a provider returned (SR-T04, SR-T05): valid address, bounded plain text, sane numbers and
 * the numeric / domain / excluded-word filters of the topic. A value that is unknown never rejects an item.
 */
final class ResultFilter
{
    private const KINDS = ['listing', 'list_page', 'article'];
    /** Gemini: the address changes with every search, so a result cannot be followed over time. */
    public const REDIRECT_HOST = 'vertexaisearch.cloud.google.com';

    /**
     * @param list<Candidate>      $candidates
     * @param array<string, mixed> $filters
     *
     * @return array{items: list<array<string, mixed>>, rejected: int}
     */
    public static function apply(array $candidates, array $filters): array
    {
        $items = [];
        $rejected = 0;
        /** @var list<string> $domains */
        $domains = $filters['domains'] ?? [];
        /** @var list<string> $exclude */
        $exclude = $filters['excludeWords'] ?? [];

        foreach ($candidates as $candidate) {
            $address = UrlValidator::normalize($candidate->url);
            if ($address === null || count($items) >= TrackingConfig::MAX_ITEMS) {
                ++$rejected;
                continue;
            }
            // Gemini returns a Google redirect; the source domain is only known from the citation title.
            $redirect = $address['host'] === self::REDIRECT_HOST;
            $domain = $redirect ? (UrlValidator::host($candidate->sourceDomain ?? '') ?? $address['host']) : $address['host'];
            $title = TextCleaner::fromWeb($candidate->title, 200);
            $title = $title === '' ? $domain : $title;

            $price = self::bounded($candidate->price, 1_000_000_000);
            $currency = in_array($candidate->currency, ['PLN', 'EUR', 'USD'], true) ? $candidate->currency : ($price === null ? null : 'PLN');
            $area = self::bounded($candidate->areaM2, 1_000_000);
            $rooms = $candidate->rooms !== null && $candidate->rooms > 0 && $candidate->rooms <= 50 ? $candidate->rooms : null;
            $kind = in_array($candidate->kind, self::KINDS, true) ? $candidate->kind : 'listing';

            if (
                !UrlValidator::inDomains($domain, $domains)
                || self::containsAny($title, $exclude)
                || ($kind === 'listing' && self::outside($filters, $currency === 'PLN' ? $price : null, $area, $rooms))
            ) {
                ++$rejected;
                continue;
            }

            $key = $redirect ? $domain . '|' . mb_strtolower($title) . '|' . $price : $address['url'];
            $hash = hash('sha256', $key);
            $items[$hash] = [
                'url' => $address['url'],
                'urlHash' => $hash,
                'domain' => $domain,
                'title' => $title,
                'kind' => $kind,
                'price' => $price,
                'currency' => $price === null ? null : $currency,
                'areaM2' => $area,
                'rooms' => $rooms,
                'location' => $candidate->location === null ? null : (TextCleaner::fromWeb($candidate->location, 120) ?: null),
                'publishedAt' => $candidate->publishedAt === null ? null : (TextCleaner::clean($candidate->publishedAt, 32) ?: null),
            ];
        }

        return ['items' => array_values($items), 'rejected' => $rejected];
    }

    private static function bounded(?float $value, int $max): ?float
    {
        return $value !== null && is_finite($value) && $value > 0 && $value <= $max ? $value : null;
    }

    /** @param list<string> $words */
    private static function containsAny(string $title, array $words): bool
    {
        foreach ($words as $word) {
            if (mb_stripos($title, $word) !== false) {
                return true;
            }
        }

        return false;
    }

    /** @param array<string, mixed> $filters */
    private static function outside(array $filters, ?float $price, ?float $area, ?int $rooms): bool
    {
        if ($price !== null && ((isset($filters['priceMin']) && $price < $filters['priceMin']) || (isset($filters['priceMax']) && $price > $filters['priceMax']))) {
            return true;
        }
        if ($area !== null && ((isset($filters['areaMin']) && $area < $filters['areaMin']) || (isset($filters['areaMax']) && $area > $filters['areaMax']))) {
            return true;
        }
        /** @var list<int> $wanted */
        $wanted = $filters['rooms'] ?? [];

        return $rooms !== null && $wanted !== [] && !in_array(min($rooms, 4), $wanted, true);
    }
}
