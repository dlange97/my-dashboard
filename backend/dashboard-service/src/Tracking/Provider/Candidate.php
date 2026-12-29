<?php

declare(strict_types=1);

namespace App\Tracking\Provider;

/** One unverified item of a provider; ResultFilter decides whether it is stored. */
final readonly class Candidate
{
    public function __construct(
        public string $url,
        public string $title,
        public string $kind = 'listing',
        public ?float $price = null,
        public ?string $currency = null,
        public ?float $areaM2 = null,
        public ?int $rooms = null,
        public ?string $location = null,
        public ?string $publishedAt = null,
        public ?string $sourceDomain = null,
    ) {
    }
}
