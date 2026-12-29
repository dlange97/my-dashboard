<?php

declare(strict_types=1);

namespace MyDashboard\Shared\EventSubscriber;

use Doctrine\DBAL\Connection;
use MyDashboard\Shared\Http\ProblemJsonResponse;
use Symfony\Component\EventDispatcher\EventSubscriberInterface;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Event\RequestEvent;
use Symfony\Component\HttpKernel\KernelEvents;
use Symfony\Component\RateLimiter\RateLimiterFactory;

/**
 * Abstract rate-limiting subscriber using Symfony's sliding-window rate limiter.
 *
 * Each service subclass declares its own bypass paths and sensitive paths.
 * Blocked requests are logged into the local `rate_limit_log` table via DBAL.
 *
 * Runs at priority 10: before the security firewall (8) and InstanceRequestListener (4).
 */
abstract class RateLimitSubscriber implements EventSubscriberInterface
{
    /** Stable `code` of the 429 problem+json. */
    public const CODE_RATE_LIMITED = 'rate_limited';

    /**
     * Path prefixes that are completely exempt from rate limiting (e.g. health checks).
     *
     * @var list<string>
     */
    protected array $bypassPaths = [];

    /**
     * Path prefixes that use the stricter (sensitive) limiter (e.g. login, register).
     *
     * @var list<string>
     */
    protected array $sensitivePaths = [];

    public function __construct(
        private readonly RateLimiterFactory $apiLimiter,
        private readonly RateLimiterFactory $apiSensitiveLimiter,
        private readonly Connection $connection,
        /**
         * Dedicated limiters for specific path prefixes (checked first), e.g. token refresh.
         * Requests matched here are logged as sensitive when blocked.
         *
         * @var array<string, RateLimiterFactory>
         */
        private readonly array $pathLimiters = [],
    ) {
    }

    public static function getSubscribedEvents(): array
    {
        return [
            KernelEvents::REQUEST => ['onKernelRequest', 10],
        ];
    }

    public function onKernelRequest(RequestEvent $event): void
    {
        if (!$event->isMainRequest()) {
            return;
        }

        $request = $event->getRequest();
        $path    = $request->getPathInfo();

        foreach ($this->bypassPaths as $bypassPath) {
            if (str_starts_with($path, $bypassPath)) {
                return;
            }
        }

        if ($this->isExempt($request)) {
            return;
        }

        $ip          = $request->getClientIp() ?? '0.0.0.0';
        $isSensitive = false;

        foreach ($this->sensitivePaths as $sensitivePath) {
            if (str_starts_with($path, $sensitivePath)) {
                $isSensitive = true;
                break;
            }
        }

        $factory = $isSensitive ? $this->apiSensitiveLimiter : $this->apiLimiter;

        foreach ($this->pathLimiters as $prefix => $pathLimiter) {
            if (str_starts_with($path, $prefix)) {
                $factory     = $pathLimiter;
                $isSensitive = true;
                break;
            }
        }
        $limiter = $factory->create($ip);
        $limit   = $limiter->consume(1);

        if (!$limit->isAccepted()) {
            $this->logBlockedRequest($request, $isSensitive);

            $retryIn = max(0, $limit->getRetryAfter()->getTimestamp() - time());

            // K2: problem+json; `error`, `message` and `retryAfter` keep the previous body members.
            $event->setResponse(new ProblemJsonResponse(
                Response::HTTP_TOO_MANY_REQUESTS,
                'Rate limit exceeded. Please slow down.',
                null,
                [
                    'code'       => self::CODE_RATE_LIMITED,
                    'retryAfter' => $retryIn,
                    'message'    => 'Rate limit exceeded. Please slow down.',
                    'error'      => 'Too many requests',
                ],
                [
                    'X-RateLimit-Retry-After' => (string) $retryIn,
                    'Retry-After'             => (string) $retryIn,
                ],
            ));
        }
    }

    /**
     * Hook for a service: requests that are not limited by IP at all (e.g. service-to-service calls that
     * arrive through the internal gateway listener and are limited by the calling service). Default: none.
     */
    protected function isExempt(\Symfony\Component\HttpFoundation\Request $request): bool
    {
        return false;
    }

    /** SEC-12: `rate_limit_log` entries older than this are deleted (opportunistically, see logBlockedRequest). */
    private const LOG_RETENTION = '30 days';

    private function logBlockedRequest(
        \Symfony\Component\HttpFoundation\Request $request,
        bool $isSensitive,
    ): void {
        try {
            $now = new \DateTimeImmutable();
            $this->connection->insert('rate_limit_log', [
                'ip'             => substr($request->getClientIp() ?? '0.0.0.0', 0, 45),
                'path'           => substr($request->getPathInfo(), 0, 500),
                'method'         => substr($request->getMethod(), 0, 10),
                // SEC-12: the column is varchar(36); an unvalidated header must not make the INSERT fail
                // (a long header used to hide the blocked request from the log). Only a UUID is stored.
                'instance_id'    => self::sanitizeInstanceId($request->headers->get('X-Instance-Id')),
                'is_sensitive'   => $isSensitive ? 1 : 0,
                'user_agent'     => substr((string) $request->headers->get('User-Agent', ''), 0, 500),
                'created_at'     => $now->format('Y-m-d H:i:s'),
            ]);

            // Retention without a scheduler (translation-service has none): ~1% of the writes purge old rows.
            if (random_int(1, 100) === 1) {
                $this->connection->executeStatement(
                    'DELETE FROM rate_limit_log WHERE created_at < :before',
                    ['before' => $now->modify('-' . self::LOG_RETENTION)->format('Y-m-d H:i:s')],
                );
            }
        } catch (\Throwable) {
            // Never let logging failures affect the response.
        }
    }

    public static function sanitizeInstanceId(?string $value): ?string
    {
        if ($value === null) {
            return null;
        }

        return preg_match('/^[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$/', $value) === 1
            ? strtolower($value)
            : null;
    }
}
