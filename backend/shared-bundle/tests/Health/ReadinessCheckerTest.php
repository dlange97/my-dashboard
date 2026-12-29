<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Tests\Health;

use Monolog\Handler\TestHandler;
use Monolog\Logger;
use MyDashboard\Shared\Controller\HealthResponseTrait;
use MyDashboard\Shared\Health\AmqpCheck;
use MyDashboard\Shared\Health\HealthCheckInterface;
use MyDashboard\Shared\Health\ReadinessChecker;
use PHPUnit\Framework\TestCase;
use Symfony\Component\HttpFoundation\JsonResponse;

final class ReadinessCheckerTest extends TestCase
{
    public function testReadyWhenAllChecksPass(): void
    {
        $checker = new ReadinessChecker([$this->check('database', 'ok'), $this->check('amqp', 'skipped')]);

        self::assertSame(['ready' => true, 'checks' => ['database' => 'ok', 'amqp' => 'skipped']], $checker->check());
    }

    public function testNotReadyAndSecretsStayInTheLog(): void
    {
        $handler = new TestHandler();
        $failing = $this->check('database', new \RuntimeException('SQLSTATE[HY000] [2002] host mysql user app'));
        $checker = new ReadinessChecker([$failing, $this->check('amqp', 'ok')], new Logger('app', [$handler]));

        $result = $checker->check();

        self::assertFalse($result['ready']);
        self::assertSame(['database' => 'fail', 'amqp' => 'ok'], $result['checks']);
        self::assertTrue($handler->hasErrorThatContains('Readiness check'));
    }

    public function testReadinessResponseIs503WhenNotReady(): void
    {
        $controller = new class () {
            use HealthResponseTrait;

            public function ready(ReadinessChecker $checker): JsonResponse
            {
                return $this->createReadinessResponse('test-service', $checker);
            }
        };

        $ok = $controller->ready(new ReadinessChecker([$this->check('database', 'ok')]));
        $fail = $controller->ready(new ReadinessChecker([$this->check('database', new \RuntimeException('down'))]));

        self::assertSame(200, $ok->getStatusCode());
        self::assertSame(503, $fail->getStatusCode());
        self::assertStringContainsString('"status":"fail"', (string) $fail->getContent());
        self::assertStringNotContainsString('down', (string) $fail->getContent());
        self::assertStringContainsString('no-store', (string) $fail->headers->get('Cache-Control'));
    }

    public function testAmqpCheckIsSkippedForNonAmqpTransports(): void
    {
        self::assertSame('skipped', (new AmqpCheck('in-memory://'))->check());
        self::assertSame('skipped', (new AmqpCheck('doctrine://default?auto_setup=0'))->check());
    }

    public function testAmqpCheckFailsWhenBrokerIsUnreachable(): void
    {
        if (!extension_loaded('amqp')) {
            self::markTestSkipped('ext-amqp not loaded');
        }

        $this->expectException(\Throwable::class);
        (new AmqpCheck('amqp://guest:guest@127.0.0.1:1/%2f/messages', 0.5))->check();
    }

    private function check(string $name, string|\Throwable $result): HealthCheckInterface
    {
        return new class ($name, $result) implements HealthCheckInterface {
            public function __construct(private string $name, private string|\Throwable $result)
            {
            }

            public function name(): string
            {
                return $this->name;
            }

            public function check(): string
            {
                if ($this->result instanceof \Throwable) {
                    throw $this->result;
                }

                return $this->result === 'skipped' ? self::SKIPPED : self::OK;
            }
        };
    }
}
