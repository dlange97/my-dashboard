<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Health;

use Psr\Log\LoggerInterface;
use Psr\Log\NullLogger;

/**
 * Runs every configured dependency check. Failure details go to the log only: the public
 * response says which dependency failed, never why (no hosts, users or driver messages).
 */
final readonly class ReadinessChecker
{
    /** @param iterable<HealthCheckInterface> $checks */
    public function __construct(
        private iterable $checks,
        private LoggerInterface $logger = new NullLogger(),
    ) {
    }

    /**
     * @return array{ready: bool, checks: array<string, string>}
     */
    public function check(): array
    {
        $ready = true;
        $results = [];

        foreach ($this->checks as $check) {
            try {
                $results[$check->name()] = $check->check();
            } catch (\Throwable $e) {
                $ready = false;
                $results[$check->name()] = 'fail';
                $this->logger->error('Readiness check "{check}" failed: {error}', [
                    'check' => $check->name(),
                    'error' => $e->getMessage(),
                    'exception_class' => $e::class,
                ]);
            }
        }

        return ['ready' => $ready, 'checks' => $results];
    }
}
