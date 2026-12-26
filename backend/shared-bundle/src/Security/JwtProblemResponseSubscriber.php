<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Security;

use Lexik\Bundle\JWTAuthenticationBundle\Event\AuthenticationFailureEvent;
use Lexik\Bundle\JWTAuthenticationBundle\Events;
use Lexik\Bundle\JWTAuthenticationBundle\Response\JWTAuthenticationFailureResponse;
use MyDashboard\Shared\Http\ProblemJsonResponse;
use Symfony\Component\EventDispatcher\EventSubscriberInterface;
use Symfony\Component\HttpFoundation\Response;

/**
 * 401 from lexik (missing, invalid or expired JWT, failed json_login) as RFC 7807 problem+json
 * (contract K2) instead of lexik's `{code, message}`. The message and the WWW-Authenticate header
 * are kept; `detail`/`error` carry the message.
 */
final class JwtProblemResponseSubscriber implements EventSubscriberInterface
{
    public static function getSubscribedEvents(): array
    {
        return [
            Events::AUTHENTICATION_FAILURE => ['toProblem', -16],
            Events::JWT_INVALID => ['toProblem', -16],
            Events::JWT_NOT_FOUND => ['toProblem', -16],
            Events::JWT_EXPIRED => ['toProblem', -16],
        ];
    }

    public function toProblem(AuthenticationFailureEvent $event): void
    {
        $original = $event->getResponse();
        if ($original instanceof ProblemJsonResponse) {
            return;
        }

        $status = $original?->getStatusCode() ?? Response::HTTP_UNAUTHORIZED;
        $detail = $original instanceof JWTAuthenticationFailureResponse
            ? $original->getMessage()
            : 'Authentication required.';

        $headers = [];
        $authenticate = $original?->headers->get('WWW-Authenticate');
        if ($authenticate !== null) {
            $headers['WWW-Authenticate'] = $authenticate;
        }

        $event->setResponse(new ProblemJsonResponse($status, $detail, headers: $headers));
    }
}
