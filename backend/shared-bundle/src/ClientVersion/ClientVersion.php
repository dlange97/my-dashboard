<?php

declare(strict_types=1);

namespace MyDashboard\Shared\ClientVersion;

/**
 * Semantic version `MAJOR.MINOR.PATCH` of a client build (web/PWA, desktop, mobile). Strict: three non-negative
 * integers without leading zeros, at most 6 digits each, nothing else (no `v`, no pre-release, no whitespace).
 */
final readonly class ClientVersion
{
    private const PATTERN = '/^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\z/';

    private function __construct(
        public int $major,
        public int $minor,
        public int $patch,
    ) {
    }

    public static function tryParse(?string $value): ?self
    {
        if ($value === null || preg_match(self::PATTERN, $value, $m) !== 1) {
            return null;
        }

        return new self((int) $m[1], (int) $m[2], (int) $m[3]);
    }

    public function isOlderThan(self $other): bool
    {
        return [$this->major, $this->minor, $this->patch] < [$other->major, $other->minor, $other->patch];
    }

    public function toString(): string
    {
        return sprintf('%d.%d.%d', $this->major, $this->minor, $this->patch);
    }
}
