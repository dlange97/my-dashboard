<?php

declare(strict_types=1);

namespace App\Tracking;

/** A refused request of the tracking API: HTTP status and a stable code for the client. */
final class TrackingException extends \RuntimeException
{
    public function __construct(
        public readonly int $status,
        public readonly string $errorCode,
        string $message,
    ) {
        parent::__construct($message);
    }

    public static function notFound(): self
    {
        return new self(404, 'not_found', 'Not found.');
    }
}
