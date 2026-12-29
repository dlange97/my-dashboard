<?php

declare(strict_types=1);

namespace App\Tracking\Provider;

use App\Tracking\FactParser;

/** Plain search APIs: the results are the items; facts are read from the title and the snippet, which is not stored. */
abstract class AbstractSearchApiProvider implements SearchProvider
{
    protected function candidate(mixed $row, SearchRequest $request, string $snippetKey, string $dateKey): ?Candidate
    {
        if (!is_array($row) || !is_string($row['url'] ?? null)) {
            return null;
        }
        $title = is_string($row['title'] ?? null) ? strip_tags($row['title']) : '';
        $snippet = $row[$snippetKey] ?? '';
        $snippet = is_array($snippet) ? implode(' ', array_filter($snippet, is_string(...))) : (is_string($snippet) ? $snippet : '');

        $kind = $request->type === 'custom' ? 'article' : self::kind($row['url'], $title);
        $facts = FactParser::parse($title);
        if ($kind === 'listing') {
            $facts = array_replace(FactParser::parse(mb_substr(strip_tags($snippet), 0, 1000)), array_filter($facts, static fn (mixed $v): bool => $v !== null));
        }

        return new Candidate(
            url: $row['url'],
            title: $title,
            kind: $kind,
            price: $facts['price'],
            currency: $facts['currency'],
            areaM2: $facts['areaM2'],
            rooms: $facts['rooms'],
            publishedAt: is_string($row[$dateKey] ?? null) ? substr($row[$dateKey], 0, 10) : null,
        );
    }

    /** A portal page with many offers is shown apart from single offers. */
    private static function kind(string $url, string $title): string
    {
        $path = strtolower((string) parse_url($url, PHP_URL_PATH));
        if (str_contains($path, '/oferta/') || str_contains($path, '/ogloszenie/')) {
            return 'listing';
        }
        $list = preg_match('#/(wyniki|szukaj|search)(/|$)|/q-#', $path) === 1
            || preg_match('/(ogłoszenia|oferty|mieszkania|domy|działki)(?!\p{L})/iu', $title) === 1
            || preg_match('/\d/', $path) !== 1;

        return $list ? 'list_page' : 'listing';
    }
}
