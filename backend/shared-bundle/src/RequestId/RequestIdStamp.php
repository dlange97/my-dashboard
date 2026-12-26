<?php

declare(strict_types=1);

namespace MyDashboard\Shared\RequestId;

use Symfony\Component\Messenger\Stamp\StampInterface;

/**
 * Carries the producer's correlation ID to the consumer (serialized with the envelope).
 */
final readonly class RequestIdStamp implements StampInterface
{
    public function __construct(public string $requestId)
    {
    }
}
