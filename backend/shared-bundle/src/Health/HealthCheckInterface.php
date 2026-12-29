<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Health;

/**
 * One dependency checked by the readiness probe (/<service>/ready).
 */
interface HealthCheckInterface
{
    public const OK = 'ok';
    public const SKIPPED = 'skipped';

    public function name(): string;

    /**
     * @return self::OK|self::SKIPPED
     * @throws \Throwable when the dependency is not usable
     */
    public function check(): string;
}
