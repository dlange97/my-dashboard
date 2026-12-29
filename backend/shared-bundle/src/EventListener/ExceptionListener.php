<?php

declare(strict_types=1);

namespace MyDashboard\Shared\EventListener;

use MyDashboard\Shared\Http\ProblemHttpException;
use MyDashboard\Shared\Http\ProblemJsonResponse;
use Psr\Log\LoggerInterface;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Event\ExceptionEvent;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;
use Symfony\Component\HttpKernel\Exception\MethodNotAllowedHttpException;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;
use Symfony\Component\Validator\ConstraintViolationListInterface;
use Symfony\Component\Validator\Exception\ValidationFailedException;

/**
 * Turns every exception into an RFC 7807 `application/problem+json` response (contract K2).
 *
 * - Validation (`ValidationFailedException`, also wrapped by `#[MapRequestPayload]`): 422 with
 *   `violations: [{propertyPath, message}]`.
 * - Malformed JSON (`#[MapRequestPayload]`, `\JsonException`): 400.
 * - `ProblemHttpException`: its status, headers, message and stable `code` (+ `violations` for 422).
 * - `HttpExceptionInterface`: its status code, headers and message (401, 403, 404, 409, 429 ...).
 * - Security `AccessDeniedException` that reached the kernel: 403.
 * - Anything else: 500. The message is shown only in debug; production gets a generic detail.
 *
 * `requestId` (correlation ID, X-Request-Id) is added by RequestIdListener on kernel.response.
 * Register on kernel.exception with a priority below the security firewall listener (1) and above
 * Symfony's ErrorListener (-128), e.g. -64.
 */
readonly class ExceptionListener
{
    public function __construct(
        private LoggerInterface $logger,
        private bool $debug = false,
    ) {
    }

    public function onKernelException(ExceptionEvent $event): void
    {
        $exception = $event->getThrowable();
        $violations = $this->findViolations($exception);

        if ($violations !== null) {
            $response = ProblemJsonResponse::validationFailed($violations);
        } elseif ($exception instanceof ProblemHttpException) {
            $response = $exception->toResponse();
        } elseif ($exception instanceof HttpExceptionInterface) {
            $status = $exception->getStatusCode();
            $response = new ProblemJsonResponse(
                $status,
                $this->httpDetail($exception, $status),
                headers: $exception->getHeaders(),
            );
        } elseif ($exception instanceof \JsonException) {
            $response = new ProblemJsonResponse(Response::HTTP_BAD_REQUEST, 'Invalid JSON body.');
        } elseif ($exception instanceof AccessDeniedException) {
            $response = new ProblemJsonResponse(Response::HTTP_FORBIDDEN, $exception->getMessage());
        } else {
            $response = new ProblemJsonResponse(
                Response::HTTP_INTERNAL_SERVER_ERROR,
                $this->debug && $exception->getMessage() !== '' ? $exception->getMessage() : 'Internal server error',
            );
        }

        $status = $response->getStatusCode();
        // framework.exceptions maps every HttpException to `error` (so that 4xx reach the log), which also lowers a deliberate
        // 5xx such as 503. Log those as `critical` here; other throwables are already logged as critical by ErrorListener.
        $level = match (true) {
            $status < 500 => 'info',
            $exception instanceof HttpExceptionInterface => 'critical',
            default => 'error',
        };
        $this->logger->log($level, 'Exception caught: ' . $exception->getMessage(), [
            'exception' => $status >= 500 ? $exception : $exception::class,
            'status'    => $status,
        ]);

        $event->setResponse($response);
    }

    private function findViolations(\Throwable $exception): ?ConstraintViolationListInterface
    {
        for ($current = $exception; $current !== null; $current = $current->getPrevious()) {
            if ($current instanceof ValidationFailedException) {
                return $current->getViolations();
            }
            // Only look through HTTP wrappers (MapRequestPayload wraps the validator exception).
            if (!$current instanceof HttpExceptionInterface) {
                return null;
            }
        }

        return null;
    }

    private function httpDetail(HttpExceptionInterface&\Throwable $exception, int $status): string
    {
        // SEC-16: framework messages carry class names and routes ("App\Entity\Note object not found by the
        // EntityValueResolver", "No route found for GET http://...: Method Not Allowed (Allow: ...)"). The client
        // gets a generic detail; the original message stays in the log. Messages written by application code
        // (e.g. "Role not found.") are meant for the client and pass through.
        if ($exception instanceof MethodNotAllowedHttpException) {
            return 'Method not allowed';
        }
        if ($exception instanceof NotFoundHttpException && $this->isFrameworkNotFound($exception->getMessage())) {
            return 'Not found';
        }

        $message = $exception->getMessage();

        return $message !== '' ? $message : (Response::$statusTexts[$status] ?? 'Error');
    }

    private function isFrameworkNotFound(string $message): bool
    {
        return str_contains($message, 'No route found for')
            || str_contains($message, 'object not found by the')
            || str_contains($message, 'EntityValueResolver');
    }
}
