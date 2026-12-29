<?php

declare(strict_types=1);

namespace App\Ai\Crypto;

/** The encryption key (compose secret) is missing or malformed. The message never carries file content. */
final class AiKeysUnavailableException extends \RuntimeException
{
    public const REASON_MISSING = 'missing';
    public const REASON_INVALID = 'invalid';

    private function __construct(private readonly string $reason)
    {
        parent::__construct('AI key encryption is not available.');
    }

    public static function missing(): self
    {
        return new self(self::REASON_MISSING);
    }

    public static function invalid(): self
    {
        return new self(self::REASON_INVALID);
    }

    public function reason(): string
    {
        return $this->reason;
    }
}
