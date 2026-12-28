<?php

declare(strict_types=1);

namespace App\Tracking\Provider;

final readonly class SearchOutcome
{
    /**
     * @param list<Candidate> $candidates
     * @param int             $rejected        items dropped because their address was not returned by the search
     * @param int|null        $costMicro       null = unknown, the whole reservation is charged (SR-T12)
     * @param string|null     $suggestionsHtml Google Search Suggestions, which must be shown with Gemini results
     */
    public function __construct(
        public array $candidates,
        public int $rejected = 0,
        public ?int $costMicro = 0,
        public ?string $suggestionsHtml = null,
    ) {
    }
}
