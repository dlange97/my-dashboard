<?php

declare(strict_types=1);

namespace App\Tracking\Provider;

use App\Ai\AiProvider;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Contracts\HttpClient\HttpClientInterface;

/** POST https://api.exa.ai/search. */
final class ExaProvider extends AbstractSearchApiProvider
{
    public function __construct(#[Autowire(service: 'exa.client')] private readonly HttpClientInterface $client)
    {
    }

    public function provider(): AiProvider
    {
        return AiProvider::Exa;
    }

    public function search(#[\SensitiveParameter] string $apiKey, string $model, SearchRequest $request, float $deadline): SearchOutcome
    {
        $body = ['query' => $request->queryText(), 'numResults' => 10, 'contents' => ['highlights' => true]];
        if ($request->domains() !== []) {
            $body['includeDomains'] = $request->domains();
        }
        $data = HttpJson::post($this->client, '/search', ['x-api-key' => $apiKey], $body, $deadline);
        if (!is_array($data['results'] ?? null)) {
            throw new ProviderException(ProviderException::NO_RESULT);
        }

        return new SearchOutcome(array_values(array_filter(array_map(fn (mixed $row): ?Candidate => $this->candidate($row, $request, 'highlights', 'publishedDate'), $data['results']))));
    }
}
