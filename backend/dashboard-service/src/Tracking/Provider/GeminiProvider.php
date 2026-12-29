<?php

declare(strict_types=1);

namespace App\Tracking\Provider;

use App\Ai\AiProvider;
use App\Tracking\FactParser;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Contracts\HttpClient\HttpClientInterface;

/**
 * Gemini Interactions API with google_search only, store: false. Google returns redirect links as citations, so an
 * item is built from a citation: its link, its source domain and the facts of the answer line it belongs to. The
 * answer text and page fragments are NOT kept (Grounding terms); the Search Suggestions are, they must be shown.
 */
final class GeminiProvider implements SearchProvider
{
    public function __construct(#[Autowire(service: 'gemini.client')] private readonly HttpClientInterface $client)
    {
    }

    public function provider(): AiProvider
    {
        return AiProvider::Gemini;
    }

    public function search(#[\SensitiveParameter] string $apiKey, string $model, SearchRequest $request, float $deadline): SearchOutcome
    {
        $data = HttpJson::post($this->client, '/v1beta/interactions', ['x-goog-api-key' => $apiKey, 'Api-Revision' => '2026-05-20'], [
            'model' => $model,
            'system_instruction' => Prompt::LINES,
            'input' => $request->toJson(),
            'tools' => [['type' => 'google_search']],
            'store' => false,
        ], $deadline);

        $searched = false;
        $suggestions = null;
        $candidates = [];
        foreach (is_array($data['steps'] ?? null) ? $data['steps'] : [] as $step) {
            $type = $step['type'] ?? null;
            if ($type === 'google_search_result') {
                $searched = true;
                foreach ($step['result'] ?? [] as $result) {
                    if (is_string($result['search_suggestions'] ?? null) && strlen($result['search_suggestions']) <= 40_000) {
                        $suggestions = $result['search_suggestions'];
                    }
                }
            } elseif ($type === 'model_output') {
                foreach ($step['content'] ?? [] as $part) {
                    $text = is_string($part['text'] ?? null) ? $part['text'] : '';
                    foreach ($part['annotations'] ?? [] as $annotation) {
                        $candidate = self::candidate($text, $annotation, $request);
                        if ($candidate !== null) {
                            $candidates[$candidate->url] ??= $candidate;
                        }
                    }
                }
            }
        }
        // An answer without a search is model memory, not a finding.
        if (!$searched) {
            throw new ProviderException(ProviderException::NO_RESULT);
        }

        return new SearchOutcome(array_values($candidates), 0, 0, $suggestions);
    }

    private static function candidate(string $text, mixed $annotation, SearchRequest $request): ?Candidate
    {
        if (!is_array($annotation) || ($annotation['type'] ?? null) !== 'url_citation' || !is_string($annotation['url'] ?? null)) {
            return null;
        }
        // Offsets are bytes of the answer text; the cited line ends at the next line break.
        $end = max(0, min(strlen($text), (int) ($annotation['end_index'] ?? 0)) - 1);
        $before = substr($text, 0, $end);
        $start = strrpos($before, "\n");
        $start = $start === false ? 0 : $start + 1;
        $stop = strpos($text, "\n", $end);
        $line = mb_scrub(substr($text, $start, ($stop === false ? strlen($text) : $stop) - $start), 'UTF-8');

        $fields = array_map(static fn (string $f): string => trim($f, " \t*-•"), explode('|', $line));
        $location = count($fields) >= 5 && $fields[4] !== '' ? $fields[4] : null;
        $facts = FactParser::parse(implode(' ; ', array_slice($fields, 0, 3)) . (isset($fields[3]) && ctype_digit($fields[3]) ? ' ; ' . $fields[3] . ' pokoje' : ''));
        $domain = is_string($annotation['title'] ?? null) ? $annotation['title'] : null;

        return new Candidate(
            url: $annotation['url'],
            title: count($fields) > 1 ? mb_substr($fields[0], 0, 120) : ($domain ?? ''),
            kind: $request->type === 'custom' ? 'article' : 'listing',
            price: $facts['price'],
            currency: $facts['currency'],
            areaM2: $facts['areaM2'],
            rooms: $facts['rooms'],
            location: $location,
            sourceDomain: $domain,
        );
    }
}
