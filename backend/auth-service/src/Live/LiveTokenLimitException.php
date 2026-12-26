<?php

declare(strict_types=1);

namespace App\Live;

/** D-L14: the user already holds the maximum of valid subscriber tokens. */
final class LiveTokenLimitException extends \RuntimeException
{
    public function __construct(public readonly int $retryAfter)
    {
        parent::__construct('Too many valid live tokens.');
    }
}
