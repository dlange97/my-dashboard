<?php

declare(strict_types=1);

namespace App\EventSubscriber;

use Doctrine\DBAL\Connection;
use MyDashboard\Shared\Http\ProblemJsonResponse;
use MyDashboard\Shared\Security\JwtUser;
use Symfony\Component\EventDispatcher\EventSubscriberInterface;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Event\RequestEvent;
use Symfony\Component\HttpKernel\KernelEvents;
use Symfony\Component\RateLimiter\RateLimiterFactory;
use Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorageInterface;

/**
 * Per-user rate limit of POST /dashboard/shopping-lists/suggest-category (SR-6): 60 per minute, keyed by the
 * authenticated user id, in its own bucket, so typing suggestions can neither exhaust the shared per-IP
 * budget of the rest of the dashboard nor be exhausted by it. The per-IP limit of this path (a separate,
 * higher bucket) is configured as a path limiter of the shared RateLimitSubscriber (services.yaml).
 *
 * Runs after the security firewall (8) and the instance listener (4), so only authenticated, authorized
 * requests consume the budget. Blocked requests are logged like the shared subscriber does: path only.
 */
final class SuggestCategoryRateLimitSubscriber implements EventSubscriberInterface
{
    public const PATH = '/dashboard/shopping-lists/suggest-category';

    public function __construct(
        private readonly RateLimiterFactory $suggestCategoryUserLimiter,
        private readonly TokenStorageInterface $tokenStorage,
        private readonly Connection $connection,
    ) {
    }

    public static function getSubscribedEvents(): array
    {
        return [KernelEvents::REQUEST => ['onKernelRequest', 3]];
    }

    public function onKernelRequest(RequestEvent $event): void
    {
        $request = $event->getRequest();
        if (!$event->isMainRequest() || !$request->isMethod('POST') || rtrim($request->getPathInfo(), '/') !== self::PATH) {
            return;
        }

        $user = $this->tokenStorage->getToken()?->getUser();
        if (!$user instanceof JwtUser || $user->getUserId() === '') {
            return;
        }

        $limit = $this->suggestCategoryUserLimiter->create('user:' . $user->getUserId())->consume(1);
        if ($limit->isAccepted()) {
            return;
        }

        $this->logBlockedRequest($request);
        $retryIn = max(0, $limit->getRetryAfter()->getTimestamp() - time());

        $event->setResponse(new ProblemJsonResponse(
            Response::HTTP_TOO_MANY_REQUESTS,
            'Rate limit exceeded. Please slow down.',
            null,
            [
                'code'       => 'rate_limited',
                'retryAfter' => $retryIn,
                'message'    => 'Rate limit exceeded. Please slow down.',
                'error'      => 'Too many requests',
            ],
            ['X-RateLimit-Retry-After' => (string) $retryIn, 'Retry-After' => (string) $retryIn],
        ));
    }

    private function logBlockedRequest(Request $request): void
    {
        try {
            $this->connection->insert('rate_limit_log', [
                'ip'           => substr($request->getClientIp() ?? '0.0.0.0', 0, 45),
                'path'         => substr($request->getPathInfo(), 0, 500),
                'method'       => $request->getMethod(),
                'instance_id'  => \MyDashboard\Shared\EventSubscriber\RateLimitSubscriber::sanitizeInstanceId($request->headers->get('X-Instance-Id')), // SEC-12
                'is_sensitive' => 1,
                'user_agent'   => substr((string) $request->headers->get('User-Agent', ''), 0, 500),
                'created_at'   => (new \DateTimeImmutable())->format('Y-m-d H:i:s'),
            ]);
        } catch (\Throwable) {
            // Never let logging failures affect the response.
        }
    }
}
