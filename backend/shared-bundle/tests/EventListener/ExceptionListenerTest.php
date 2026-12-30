<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Tests\EventListener;

use MyDashboard\Shared\EventListener\ExceptionListener;
use MyDashboard\Shared\Http\ProblemHttpException;
use MyDashboard\Shared\Validation\Violation;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;
use Psr\Log\AbstractLogger;
use Psr\Log\NullLogger;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Event\ExceptionEvent;
use Symfony\Component\HttpKernel\Exception\HttpException;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\HttpKernel\Exception\TooManyRequestsHttpException;
use Symfony\Component\HttpKernel\HttpKernelInterface;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;

final class ExceptionListenerTest extends TestCase
{
    /** @return array<string, mixed> */
    private function handle(\Throwable $exception, bool $debug = false, ?Response &$response = null): array
    {
        $event = new ExceptionEvent(
            self::createStub(HttpKernelInterface::class),
            new Request(),
            HttpKernelInterface::MAIN_REQUEST,
            $exception,
        );
        (new ExceptionListener(new NullLogger(), $debug))->onKernelException($event);
        $response = $event->getResponse();
        self::assertNotNull($response);
        self::assertSame('application/problem+json', $response->headers->get('Content-Type'));

        /** @var array<string, mixed> $body */
        $body = json_decode((string) $response->getContent(), true, 512, JSON_THROW_ON_ERROR);

        return $body;
    }

    public function testHttpExceptionKeepsStatusMessageAndHeaders(): void
    {
        $body = $this->handle(new TooManyRequestsHttpException(30, 'Slow down.'), response: $response);

        self::assertSame(429, $body['status']);
        self::assertSame('Slow down.', $body['detail']);
        self::assertSame('Slow down.', $body['error']);
        self::assertSame('about:blank', $body['type']);
        self::assertSame('Too Many Requests', $body['title']);
        self::assertSame('30', $response?->headers->get('Retry-After'));
    }

    public function testProblemHttpExceptionCarriesCodeViolationsAndHeaders(): void
    {
        $invalid = $this->handle(ProblemHttpException::invalidField('userId', 'Cannot share.', 'share_target_invalid'));
        self::assertSame(422, $invalid['status']);
        self::assertSame('Validation failed', $invalid['title']);
        self::assertSame('share_target_invalid', $invalid['code']);
        self::assertSame([['propertyPath' => 'userId', 'message' => 'Cannot share.']], $invalid['violations']);
        self::assertSame('userId: Cannot share.', $invalid['detail']);

        $down = $this->handle(new ProblemHttpException(503, 'Try later.', 'auth_unavailable', [['propertyPath' => 'x', 'message' => 'y']], ['Retry-After' => '5']), response: $response);
        self::assertSame(503, $down['status']);
        self::assertSame('auth_unavailable', $down['code']);
        self::assertArrayNotHasKey('violations', $down, 'violations only for 422');
        self::assertSame('5', $response?->headers->get('Retry-After'));
    }

    /** @return iterable<string, array{\Throwable, string}> */
    public static function logLevels(): iterable
    {
        yield 'deliberate 503' => [new ProblemHttpException(503, 'Try later.', 'auth_unavailable'), 'critical'];
        yield 'HttpException 500' => [new HttpException(500, 'Broken.'), 'critical'];
        yield '403' => [new HttpException(403, 'No.'), 'info'];
        yield 'unexpected' => [new \RuntimeException('Boom.'), 'error'];
    }

    #[DataProvider('logLevels')]
    public function testLogLevel(\Throwable $exception, string $expected): void
    {
        $logger = new class () extends AbstractLogger {
            /** @var list<mixed> */
            public array $levels = [];

            public function log($level, string|\Stringable $message, array $context = []): void
            {
                $this->levels[] = $level;
            }
        };
        $kernel = self::createStub(HttpKernelInterface::class);
        (new ExceptionListener($logger))->onKernelException(
            new ExceptionEvent($kernel, new Request(), HttpKernelInterface::MAIN_REQUEST, $exception),
        );

        self::assertSame([$expected], $logger->levels);
    }

    public function testEmptyHttpMessageFallsBackToStatusText(): void
    {
        self::assertSame('Not Found', $this->handle(new NotFoundHttpException())['detail']);
    }

    /** SEC-16: framework messages (class names, routes) never reach the client. */
    public function testFrameworkNotFoundAndMethodNotAllowedAreGeneric(): void
    {
        $entity = new NotFoundHttpException('"App\Entity\Note" object not found by the "Symfony\Bridge\Doctrine\ArgumentResolver\EntityValueResolver".');
        self::assertSame('Not found', $this->handle($entity)['detail']);

        $route = new NotFoundHttpException('No route found for "GET http://localhost/dashboard/x"');
        self::assertSame('Not found', $this->handle($route)['detail']);

        $method = new \Symfony\Component\HttpKernel\Exception\MethodNotAllowedHttpException(['PUT', 'PATCH'], 'No route found for "GET http://localhost/dashboard/notes/11": Method Not Allowed (Allow: PUT, PATCH, DELETE)');
        $body = $this->handle($method);
        self::assertSame('Method not allowed', $body['detail']);
        self::assertStringNotContainsString('Allow:', json_encode($body, JSON_THROW_ON_ERROR));

        // Messages written by application code are meant for the client.
        self::assertSame('Role not found.', $this->handle(new NotFoundHttpException('Role not found.'))['detail']);
    }

    public function testValidationWrappedByMapRequestPayloadIs422WithViolations(): void
    {
        $wrapped = new HttpException(422, 'invalid', Violation::exception('title', 'This value should not be blank.'));
        $body = $this->handle($wrapped);

        self::assertSame(422, $body['status']);
        self::assertSame('Validation failed', $body['title']);
        self::assertSame([['propertyPath' => 'title', 'message' => 'This value should not be blank.']], $body['violations']);
        self::assertSame('title: This value should not be blank.', $body['detail']);
    }

    public function testDomainViolationIs422(): void
    {
        $body = $this->handle(Violation::exception('role', 'Unsupported role.'));

        self::assertSame(422, $body['status']);
        self::assertSame('role', $body['violations'][0]['propertyPath']);
    }

    public function testJsonExceptionIs400(): void
    {
        self::assertSame(400, $this->handle(new \JsonException('Syntax error'))['status']);
    }

    public function testSecurityAccessDeniedIs403(): void
    {
        self::assertSame(403, $this->handle(new AccessDeniedException())['status']);
    }

    public function testUnexpectedErrorHidesDetailsOutsideDebug(): void
    {
        $body = $this->handle(new \RuntimeException('SQLSTATE secret'));
        self::assertSame(500, $body['status']);
        self::assertSame('Internal server error', $body['detail']);

        self::assertSame('SQLSTATE secret', $this->handle(new \RuntimeException('SQLSTATE secret'), true)['detail']);
    }

    public function testViolationsInsideNonHttpExceptionAreNotUnwrapped(): void
    {
        $body = $this->handle(new \LogicException('x', 0, Violation::exception('a', 'b')));
        self::assertSame(500, $body['status']);
    }
}
