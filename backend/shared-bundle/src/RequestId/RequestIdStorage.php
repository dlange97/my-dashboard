<?php

declare(strict_types=1);

namespace MyDashboard\Shared\RequestId;

use Symfony\Component\Uid\Uuid;

/**
 * Correlation ID of the unit of work being processed: an HTTP request (X-Request-Id) or a
 * consumed Messenger message (RequestIdStamp). Read by the Monolog processor.
 *
 * Deliberately NOT a ResetInterface service: the Messenger worker resets services after each
 * message, before it logs the acknowledgement, and that log line must still carry the ID.
 * RequestIdWorkerSubscriber manages the lifecycle in the worker instead.
 */
final class RequestIdStorage
{
    public const HEADER = 'X-Request-Id';

    /** Accepts IDs from nginx ($request_id: 32 hex) and from clients (UUID, ULID, trace IDs). */
    private const VALID_PATTERN = '/^[A-Za-z0-9._:-]{8,128}$/';

    private ?string $requestId = null;

    public function get(): ?string
    {
        return $this->requestId;
    }

    public function set(?string $requestId): void
    {
        $this->requestId = $requestId;
    }

    public static function isValid(?string $requestId): bool
    {
        return $requestId !== null && preg_match(self::VALID_PATTERN, $requestId) === 1;
    }

    public static function generate(): string
    {
        return Uuid::v4()->toRfc4122();
    }
}
