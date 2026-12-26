<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Health;

/**
 * The AMQP broker accepts a connection with the service credentials (ext-amqp).
 * Skipped when the transport is not AMQP (e.g. in-memory/doctrine in tests).
 */
final readonly class AmqpCheck implements HealthCheckInterface
{
    public function __construct(
        private string $dsn,
        private float $timeoutSeconds = 2.0,
    ) {
    }

    public function name(): string
    {
        return 'amqp';
    }

    public function check(): string
    {
        $parts = parse_url($this->dsn);
        $scheme = is_array($parts) ? ($parts['scheme'] ?? '') : '';
        if (!in_array($scheme, ['amqp', 'amqps'], true)) {
            return self::SKIPPED;
        }

        if (!extension_loaded('amqp')) {
            throw new \RuntimeException('ext-amqp is not loaded.');
        }

        $path = explode('/', trim($parts['path'] ?? '', '/'));
        $connection = new \AMQPConnection([
            'host' => $parts['host'] ?? 'localhost',
            'port' => $parts['port'] ?? ($scheme === 'amqps' ? 5671 : 5672),
            'login' => urldecode($parts['user'] ?? 'guest'),
            'password' => urldecode($parts['pass'] ?? 'guest'),
            'vhost' => $path[0] !== '' ? urldecode($path[0]) : '/',
            'connect_timeout' => $this->timeoutSeconds,
            'read_timeout' => $this->timeoutSeconds,
            'write_timeout' => $this->timeoutSeconds,
        ]);
        $connection->connect();
        $connection->disconnect();

        return self::OK;
    }
}
