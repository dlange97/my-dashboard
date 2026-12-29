<?php

declare(strict_types=1);

namespace App\Tracking\Provider;

use App\Ai\AiProvider;
use App\Tracking\TrackingConfig;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Contracts\HttpClient\HttpClientInterface;

/**
 * Claude Messages API with the basic web search tool (web_search_20250305) and the report_offers tool; no other tool
 * (SR-T01). max_uses counts over the continuations of pause_turn (SR-T11).
 */
final class AnthropicProvider implements SearchProvider
{
    private const API_VERSION = '2026-10-21';

    public function __construct(
        #[Autowire(service: 'anthropic.client')]
        private readonly HttpClientInterface $client,
        private readonly TrackingConfig $config,
    ) {
    }

    public function provider(): AiProvider
    {
        return AiProvider::Anthropic;
    }

    public function search(#[\SensitiveParameter] string $apiKey, string $model, SearchRequest $request, float $deadline): SearchOutcome
    {
        $search = ['type' => 'web_search_20250305', 'name' => 'web_search', 'max_uses' => TrackingConfig::MAX_SEARCHES, 'user_location' => ['type' => 'approximate', 'country' => 'PL']];
        if ($request->domains() !== []) {
            $search['allowed_domains'] = $request->domains();
        }
        $report = ['name' => 'report_offers', 'description' => 'Report the found items.', 'strict' => true, 'input_schema' => Prompt::reportSchema()];
        $messages = [['role' => 'user', 'content' => $request->toJson()]];
        $sources = [];
        $cost = 0;

        for ($turn = 0; $turn <= TrackingConfig::MAX_CONTINUATIONS; ++$turn) {
            try {
                $data = HttpJson::post($this->client, '/v1/messages', ['x-api-key' => $apiKey, 'anthropic-version' => self::API_VERSION], [
                    'model' => $model,
                    'max_tokens' => TrackingConfig::MAX_OUTPUT_TOKENS,
                    'system' => Prompt::TOOL,
                    'messages' => $messages,
                    'tools' => [$search, $report],
                ], $deadline);
            } catch (ProviderException $e) {
                // A failed continuation: the earlier turns were billed.
                throw $turn === 0 ? $e : new ProviderException($e->reason, true, $e->retryAfterSeconds);
            }
            $usage = is_array($data['usage'] ?? null) ? $data['usage'] : [];
            $searches = (int) ($usage['server_tool_use']['web_search_requests'] ?? 0);
            $input = (int) ($usage['input_tokens'] ?? 0) + (int) ($usage['cache_read_input_tokens'] ?? 0) + (int) ($usage['cache_creation_input_tokens'] ?? 0);
            $cost += $this->config->costMicro(AiProvider::Anthropic, $model, $input, (int) ($usage['output_tokens'] ?? 0), $searches);
            $content = is_array($data['content'] ?? null) ? $data['content'] : [];

            foreach ($content as $block) {
                if (is_array($block) && ($block['type'] ?? null) === 'web_search_tool_result' && is_array($block['content'] ?? null) && array_is_list($block['content'])) {
                    foreach ($block['content'] as $result) {
                        Prompt::addSource($sources, $result['url'] ?? null, $result['title'] ?? null);
                    }
                }
            }
            foreach ($content as $block) {
                if (is_array($block) && ($block['type'] ?? null) === 'tool_use' && ($block['name'] ?? null) === 'report_offers') {
                    $matched = Prompt::match($block['input']['items'] ?? null, $sources);

                    return new SearchOutcome($matched['candidates'], $matched['rejected'], $cost);
                }
            }

            $search['max_uses'] -= $searches;
            if (($data['stop_reason'] ?? null) !== 'pause_turn' || $search['max_uses'] < 1 || $cost >= $this->config->reservationMicro(AiProvider::Anthropic, $model)) {
                break;
            }
            $messages[] = ['role' => 'assistant', 'content' => $content];
        }

        throw new ProviderException(ProviderException::NO_RESULT, true);
    }
}
