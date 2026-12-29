<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Tests\Security;

use Lexik\Bundle\JWTAuthenticationBundle\Event\JWTNotFoundEvent;
use Lexik\Bundle\JWTAuthenticationBundle\Events;
use Lexik\Bundle\JWTAuthenticationBundle\Response\JWTAuthenticationFailureResponse;
use MyDashboard\Shared\Http\ProblemJsonResponse;
use MyDashboard\Shared\Security\JwtProblemResponseSubscriber;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Security\Core\Exception\AuthenticationException;

final class JwtProblemResponseSubscriberTest extends TestCase
{
    public function testLexikFailureBecomesProblemJson(): void
    {
        self::assertArrayHasKey(Events::JWT_NOT_FOUND, JwtProblemResponseSubscriber::getSubscribedEvents());

        $event = new JWTNotFoundEvent(
            new AuthenticationException(),
            new JWTAuthenticationFailureResponse('JWT Token not found'),
        );
        (new JwtProblemResponseSubscriber())->toProblem($event);

        $response = $event->getResponse();
        self::assertInstanceOf(ProblemJsonResponse::class, $response);
        self::assertSame(401, $response->getStatusCode());
        self::assertSame('Bearer', $response->headers->get('WWW-Authenticate'));
        $body = json_decode((string) $response->getContent(), true);
        self::assertSame('JWT Token not found', $body['detail']);
        self::assertSame('JWT Token not found', $body['error']);
    }
}
