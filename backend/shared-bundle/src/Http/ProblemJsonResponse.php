<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Http;

use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\Validator\ConstraintViolationListInterface;

/**
 * RFC 7807 error response (contract K2).
 *
 * Members: `type` (always `about:blank`), `title`, `status`, `detail`, optional `violations`
 * (`[{propertyPath, message}]`, 422 only) and `requestId` (added by RequestIdListener).
 * `error` mirrors `detail` during the transition period so legacy clients keep working.
 */
final class ProblemJsonResponse extends JsonResponse
{
    public const CONTENT_TYPE = 'application/problem+json';
    public const VALIDATION_TITLE = 'Validation failed';

    /**
     * @param array<string, mixed>  $extra   additional members (e.g. `violations`)
     * @param array<string, string|list<string>> $headers
     */
    public function __construct(
        int $status,
        string $detail,
        ?string $title = null,
        array $extra = [],
        array $headers = [],
    ) {
        $payload = [
            'type'   => 'about:blank',
            'title'  => $title ?? (Response::$statusTexts[$status] ?? 'Error'),
            'status' => $status,
            'detail' => $detail,
        ] + $extra + ['error' => $detail];

        parent::__construct($payload, $status, ['Content-Type' => self::CONTENT_TYPE] + $headers);
    }

    /** 422 with `violations`; `detail` lists them as "path: message" (also the legacy `error`). */
    public static function validationFailed(ConstraintViolationListInterface $violations): self
    {
        $items = [];
        $lines = [];
        foreach ($violations as $violation) {
            $path = $violation->getPropertyPath();
            $message = (string) $violation->getMessage();
            $items[] = ['propertyPath' => $path, 'message' => $message];
            $lines[] = $path !== '' ? $path . ': ' . $message : $message;
        }

        return new self(
            Response::HTTP_UNPROCESSABLE_ENTITY,
            $lines !== [] ? implode('; ', $lines) : 'The request payload is invalid.',
            self::VALIDATION_TITLE,
            ['violations' => $items],
        );
    }

    /** 422 for a single field, for checks that cannot be expressed as a DTO constraint. */
    public static function violation(string $propertyPath, string $message): self
    {
        return new self(
            Response::HTTP_UNPROCESSABLE_ENTITY,
            $propertyPath . ': ' . $message,
            self::VALIDATION_TITLE,
            ['violations' => [['propertyPath' => $propertyPath, 'message' => $message]]],
        );
    }
}
