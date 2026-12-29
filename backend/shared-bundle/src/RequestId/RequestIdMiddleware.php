<?php

declare(strict_types=1);

namespace MyDashboard\Shared\RequestId;

use Symfony\Component\Messenger\Envelope;
use Symfony\Component\Messenger\Middleware\MiddlewareInterface;
use Symfony\Component\Messenger\Middleware\StackInterface;
use Symfony\Component\Messenger\Stamp\ReceivedStamp;

/**
 * Producer side: stamps every dispatched message with the current correlation ID (or a fresh
 * one outside HTTP, e.g. a console command), so the consumer can log with the same ID.
 * Received (consumed) envelopes keep their stamp untouched.
 */
final readonly class RequestIdMiddleware implements MiddlewareInterface
{
    public function __construct(private RequestIdStorage $storage)
    {
    }

    public function handle(Envelope $envelope, StackInterface $stack): Envelope
    {
        if ($envelope->last(ReceivedStamp::class) === null && $envelope->last(RequestIdStamp::class) === null) {
            $envelope = $envelope->with(new RequestIdStamp($this->storage->get() ?? RequestIdStorage::generate()));
        }

        return $stack->next()->handle($envelope, $stack);
    }
}
