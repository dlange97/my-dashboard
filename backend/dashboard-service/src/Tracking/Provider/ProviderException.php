<?php

declare(strict_types=1);

namespace App\Tracking\Provider;

/**
 * A provider could not serve the run. Carries a code only: never a message, header or body of the vendor (SR-T17),
 * those may contain a part of the key.
 */
final class ProviderException extends \RuntimeException
{
    public const AUTH = 'auth';
    public const QUOTA = 'quota';
    public const RATE_LIMITED = 'rate_limited';
    public const UNAVAILABLE = 'unavailable';
    public const TIMEOUT = 'timeout';
    public const REJECTED = 'rejected';
    public const NO_RESULT = 'no_result';

    public function __construct(
        public readonly string $reason,
        /** Whether the vendor may have billed the call (unknown usage = charge the reservation). */
        public readonly bool $maybeBilled = false,
        public readonly ?int $retryAfterSeconds = null,
    ) {
        parent::__construct('Provider failed: ' . $reason);
    }
}
