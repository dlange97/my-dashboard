<?php

declare(strict_types=1);

namespace App\Tracking\Provider;

use App\Ai\AiProvider;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Contracts\HttpClient\HttpClientInterface;

/** POST https://api.search.brave.com/res/v1/web/search (POST keeps the query out of URL logs). */
final class BraveProvider extends AbstractSearchApiProvider
{
    public function __construct(#[Autowire(service: 'brave.client')] private readonly HttpClientInterface $client)
    {
    }

    public function provider(): AiProvider
    {
        return AiProvider::Brave;
    }

    public function search(#[\SensitiveParameter] string $apiKey, string $model, SearchRequest $request, float $deadline): SearchOutcome
    {
        $query = $request->queryText();
        if ($request->domains() !== []) {
            $query .= ' (' . implode(' OR ', array_map(static fn (string $d): string => 'site:' . $d, $request->domains())) . ')';
        }
        $data = HttpJson::post($this->client, '/res/v1/web/search', ['X-Subscription-Token' => $apiKey], ['q' => $query, 'count' => 20, 'country' => 'PL', 'text_decorations' => false], $deadline);
        $rows = is_array($data['web'] ?? null) ? ($data['web']['results'] ?? []) : [];

        return new SearchOutcome(array_values(array_filter(array_map(fn (mixed $row): ?Candidate => $this->candidate($row, $request, 'description', 'page_age'), is_array($rows) ? $rows : []))));
    }
}
