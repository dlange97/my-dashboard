<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Http;

use Symfony\Component\HttpKernel\Exception\HttpException;

/**
 * HTTP error with a stable machine-readable `code` (contract K2), rendered by ExceptionListener as
 * problem+json `{..., code, violations?}`. Use it when a client must react to this error specifically.
 */
final class ProblemHttpException extends HttpException
{
    /**
     * @param list<array{propertyPath: string, message: string}> $violations rendered for 422 only
     * @param array<string, string>                              $headers
     * @param array<string, mixed>                               $extra      additional problem members (e.g. `minClientVersion`)
     */
    public function __construct(
        int $statusCode,
        string $message,
        public readonly string $problemCode,
        public readonly array $violations = [],
        array $headers = [],
        ?\Throwable $previous = null,
        public readonly array $extra = [],
    ) {
        parent::__construct($statusCode, $message, $previous, $headers);
    }

    /** 422 for one field with a `code`, e.g. a share target that cannot receive the share. */
    public static function invalidField(string $propertyPath, string $message, string $problemCode): self
    {
        return new self(
            422,
            $propertyPath . ': ' . $message,
            $problemCode,
            [['propertyPath' => $propertyPath, 'message' => $message]],
        );
    }

    public function toResponse(): ProblemJsonResponse
    {
        $extra = ['code' => $this->problemCode] + $this->extra;
        $title = null;
        if ($this->violations !== [] && $this->getStatusCode() === 422) {
            $extra['violations'] = $this->violations;
            $title = ProblemJsonResponse::VALIDATION_TITLE;
        }

        return new ProblemJsonResponse($this->getStatusCode(), $this->getMessage(), $title, $extra, $this->getHeaders());
    }
}
