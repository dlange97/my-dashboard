<?php

declare(strict_types=1);

namespace App\Live;

final readonly class IssuedSubscriberToken
{
    /** @param list<string> $topics */
    public function __construct(
        #[\SensitiveParameter] public string $token,
        public \DateTimeImmutable $expiresAt,
        public array $topics,
    ) {
    }

    public function expiresAtIso(): string
    {
        return $this->expiresAt->setTimezone(new \DateTimeZone('UTC'))->format('Y-m-d\TH:i:s\Z');
    }
}
