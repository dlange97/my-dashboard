<?php

declare(strict_types=1);

namespace App\EventSubscriber;

use MyDashboard\Shared\Http\ProblemJsonResponse;
use Symfony\Component\EventDispatcher\EventSubscriberInterface;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Event\RequestEvent;
use Symfony\Component\HttpKernel\KernelEvents;

/**
 * SEC-17: rejects an oversized request body (413 problem+json) before it is read and parsed.
 * The largest legitimate body is a note (60 000 bytes of HTML) plus JSON overhead, so 256 KiB is
 * generous. The edge (nginx `client_max_body_size`) stays the first barrier; this one holds
 * wherever the service is reached without it.
 *
 * Runs before the rate limiter (10) and the firewall (8): an oversized body costs nothing.
 */
final class RequestBodyLimitSubscriber implements EventSubscriberInterface
{
    public const MAX_BODY_BYTES = 262144;

    /** W9 (SR-10): the AI integration payload is a key (<= 512 characters), a model name and a flag. */
    public const MAX_AI_INTEGRATION_BODY_BYTES = 4096;

    public static function getSubscribedEvents(): array
    {
        return [KernelEvents::REQUEST => ['onKernelRequest', 12]];
    }

    public function onKernelRequest(RequestEvent $event): void
    {
        if (!$event->isMainRequest()) {
            return;
        }

        $request = $event->getRequest();
        $length = $request->headers->get('Content-Length');
        $max = AiIntegrationRequestSubscriber::matches($request) ? self::MAX_AI_INTEGRATION_BODY_BYTES : self::MAX_BODY_BYTES;
        if ($length !== null && ctype_digit($length) && (int) $length > $max) {
            $event->setResponse(new ProblemJsonResponse(
                Response::HTTP_REQUEST_ENTITY_TOO_LARGE,
                sprintf('Request body must not exceed %d bytes.', $max),
            ));
        }
    }
}
