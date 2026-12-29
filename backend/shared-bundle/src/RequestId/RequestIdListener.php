<?php

declare(strict_types=1);

namespace MyDashboard\Shared\RequestId;

use MyDashboard\Shared\Http\ProblemJsonResponse;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Event\RequestEvent;
use Symfony\Component\HttpKernel\Event\ResponseEvent;

/**
 * Takes the correlation ID from the X-Request-Id header (set by nginx) or generates one,
 * exposes it to logs (RequestIdStorage), as the request attribute `request_id`, and echoes it
 * in the response header. Register on kernel.request with a high priority (before the firewall),
 * so authentication logs already carry the ID.
 */
final readonly class RequestIdListener
{
    public const ATTRIBUTE = 'request_id';

    public function __construct(private RequestIdStorage $storage)
    {
    }

    public function onKernelRequest(RequestEvent $event): void
    {
        if (!$event->isMainRequest()) {
            return;
        }

        $request = $event->getRequest();
        $incoming = $request->headers->get(RequestIdStorage::HEADER);
        $requestId = RequestIdStorage::isValid($incoming) ? (string) $incoming : RequestIdStorage::generate();

        $this->storage->set($requestId);
        $request->attributes->set(self::ATTRIBUTE, $requestId);
    }

    public function onKernelResponse(ResponseEvent $event): void
    {
        if (!$event->isMainRequest()) {
            return;
        }

        $requestId = $this->storage->get();
        if ($requestId === null) {
            return;
        }

        $response = $event->getResponse();
        $response->headers->set(RequestIdStorage::HEADER, $requestId);
        $this->addToProblem($response, $requestId);
    }

    /** K2: problem+json bodies carry the correlation ID as the `requestId` extension member. */
    private function addToProblem(Response $response, string $requestId): void
    {
        if (
            !$response instanceof JsonResponse
            || !str_starts_with((string) $response->headers->get('Content-Type'), ProblemJsonResponse::CONTENT_TYPE)
        ) {
            return;
        }

        try {
            $payload = json_decode((string) $response->getContent(), true, 512, JSON_THROW_ON_ERROR);
        } catch (\JsonException) {
            return;
        }

        if (is_array($payload) && !array_key_exists('requestId', $payload)) {
            $payload['requestId'] = $requestId;
            $response->setData($payload);
        }
    }
}
