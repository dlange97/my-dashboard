<?php

declare(strict_types=1);

namespace App\Shopping;

/** Result of a category suggestion; serialized as exactly {category, source, confidence} (SR-4). */
final readonly class CategorySuggestion
{
    public const SOURCE_HISTORY = 'history';
    public const SOURCE_DICTIONARY = 'dictionary';
    public const SOURCE_NONE = 'none';

    public const CONFIDENCE_HIGH = 'high';
    public const CONFIDENCE_LOW = 'low';

    private function __construct(
        public ?ShoppingCategory $category,
        public string $source,
        public string $confidence,
    ) {
    }

    public static function none(): self
    {
        return new self(null, self::SOURCE_NONE, self::CONFIDENCE_LOW);
    }

    public static function fromHistory(ShoppingCategory $category, bool $confident): self
    {
        return new self($category, self::SOURCE_HISTORY, $confident ? self::CONFIDENCE_HIGH : self::CONFIDENCE_LOW);
    }

    public static function fromDictionary(ShoppingCategory $category, bool $confident): self
    {
        return new self($category, self::SOURCE_DICTIONARY, $confident ? self::CONFIDENCE_HIGH : self::CONFIDENCE_LOW);
    }

    /** @return array{category: string|null, source: string, confidence: string} */
    public function toArray(): array
    {
        return [
            'category'   => $this->category?->value,
            'source'     => $this->source,
            'confidence' => $this->confidence,
        ];
    }
}
