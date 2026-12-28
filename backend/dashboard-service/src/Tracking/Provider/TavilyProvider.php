<?php

declare(strict_types=1);

namespace App\Tracking\Provider;

use App\Ai\AiProvider;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Contracts\HttpClient\HttpClientInterface;

/** POST https://api.tavily.com/search, basic depth (1 credit of the 1000 free per month). */
final class TavilyProvider extends AbstractSearchApiProvider
{
    public function __construct(#[Autowire(service: 'tavily.client')] private readonly HttpClientInterface $client)
    {
    }

    public function provider(): AiProvider
    {
        return AiProvider::Tavily;
    }

    public function search(#[\SensitiveParameter] string $apiKey, string $model, SearchRequest $request, float $deadline): SearchOutcome
    {
        $body = ['query' => $request->queryText(), 'search_depth' => 'basic', 'max_results' => 20];
        if ($request->domains() !== []) {
            $body['include_domains'] = $request->domains();
        }
        if ($request->type === 'custom' && is_int($request->filters['maxAgeDays'] ?? null)) {
            $body['time_range'] = match (true) {
                $request->filters['maxAgeDays'] <= 7 => 'week',
                $request->filters['maxAgeDays'] <= 30 => 'month',
                default => 'year',
            };
        }
        $data = HttpJson::post($this->client, '/search', ['Authorization' => 'Bearer ' . $apiKey], $body, $deadline);
        if (!is_array($data['results'] ?? null)) {
            throw new ProviderException(ProviderException::NO_RESULT);
        }

        return new SearchOutcome(array_values(array_filter(array_map(fn (mixed $row): ?Candidate => $this->candidate($row, $request, 'content', 'published_date'), $data['results']))));
    }
}
