<?php

declare(strict_types=1);

namespace App\Tracking\Provider;

use App\Ai\AiProvider;
use App\Tracking\TrackingConfig;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Contracts\HttpClient\HttpClientInterface;

/** OpenAI Responses API with web_search and the report_offers function, store: false (SR-T21). One request. */
final class OpenAiProvider implements SearchProvider
{
    public function __construct(
        #[Autowire(service: 'openai.client')]
        private readonly HttpClientInterface $client,
        private readonly TrackingConfig $config,
    ) {
    }

    public function provider(): AiProvider
    {
        return AiProvider::OpenAi;
    }

    public function search(#[\SensitiveParameter] string $apiKey, string $model, SearchRequest $request, float $deadline): SearchOutcome
    {
        $search = ['type' => 'web_search', 'user_location' => ['type' => 'approximate', 'country' => 'PL']];
        if ($request->domains() !== []) {
            $search['filters'] = ['allowed_domains' => $request->domains()];
        }
        $data = HttpJson::post($this->client, '/v1/responses', ['Authorization' => 'Bearer ' . $apiKey], [
            'model' => $model,
            'instructions' => Prompt::TOOL,
            'input' => $request->toJson(),
            'store' => false,
            'max_output_tokens' => TrackingConfig::MAX_OUTPUT_TOKENS,
            'max_tool_calls' => TrackingConfig::MAX_SEARCHES,
            'include' => ['web_search_call.action.sources'],
            'tools' => [$search, ['type' => 'function', 'name' => 'report_offers', 'description' => 'Report the found items.', 'strict' => true, 'parameters' => Prompt::reportSchema()]],
        ], $deadline);

        $sources = [];
        $items = null;
        $searches = 0;
        foreach (is_array($data['output'] ?? null) ? $data['output'] : [] as $output) {
            $type = $output['type'] ?? null;
            if ($type === 'web_search_call') {
                ++$searches;
                foreach ($output['action']['sources'] ?? [] as $source) {
                    Prompt::addSource($sources, $source['url'] ?? null, $source['title'] ?? null);
                }
            } elseif ($type === 'message') {
                foreach ($output['content'] ?? [] as $part) {
                    foreach ($part['annotations'] ?? [] as $annotation) {
                        Prompt::addSource($sources, $annotation['url'] ?? null, $annotation['title'] ?? null);
                    }
                }
            } elseif ($type === 'function_call' && ($output['name'] ?? null) === 'report_offers') {
                $arguments = json_decode((string) ($output['arguments'] ?? ''), true);
                $items = is_array($arguments) ? ($arguments['items'] ?? null) : null;
            }
        }
        $matched = Prompt::match($items, $sources);
        $usage = is_array($data['usage'] ?? null) ? $data['usage'] : null;
        $cost = $usage === null ? null : $this->config->costMicro(AiProvider::OpenAi, $model, (int) ($usage['input_tokens'] ?? 0), (int) ($usage['output_tokens'] ?? 0), $searches);

        return new SearchOutcome($matched['candidates'], $matched['rejected'], $cost);
    }
}
