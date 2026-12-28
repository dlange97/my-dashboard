<?php

declare(strict_types=1);

namespace App\Ai;

/** AI vendors an instance can configure an API key for (W9). The value is stored and used in the API path. */
enum AiProvider: string
{
    case Gemini = 'gemini';
    case OpenAi = 'openai';
    case Anthropic = 'anthropic';
    // Search-only APIs (tracking): they return links, no language model.
    case Tavily = 'tavily';
    case Exa = 'exa';
    case Brave = 'brave';

    public function label(): string
    {
        return match ($this) {
            self::Gemini => 'Gemini',
            self::OpenAi => 'ChatGPT (OpenAI)',
            self::Anthropic => 'Claude (Anthropic)',
            self::Tavily => 'Tavily',
            self::Exa => 'Exa',
            self::Brave => 'Brave Search',
        };
    }

    /** Paid per use: covered by the monthly money limit of the instance. The others run on free quotas. */
    public function isPaid(): bool
    {
        return $this === self::OpenAi || $this === self::Anthropic;
    }

    public function minKeyLength(): int
    {
        return 20;
    }

    public function maxKeyLength(): int
    {
        return match ($this) {
            self::Gemini, self::Tavily, self::Exa, self::Brave => 256,
            self::OpenAi, self::Anthropic => 512,
        };
    }

    /**
     * Characters a key of this vendor may contain. Deliberately a character set, NOT a prefix pattern: a new key
     * format of the vendor must not be blocked. Quotes, spaces, control and non-ASCII characters are never valid
     * (the key is later sent in an HTTP header).
     */
    public function keyCharacterPattern(): string
    {
        return '/^[A-Za-z0-9._~+\/=-]+$/D';
    }

    /** @return list<string> */
    public static function values(): array
    {
        return array_map(static fn (self $p): string => $p->value, self::cases());
    }
}
