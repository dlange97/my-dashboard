<?php

declare(strict_types=1);

namespace App\EventSubscriber;

use MyDashboard\Shared\EventListener\InstanceRequestListener;
use MyDashboard\Shared\EventSubscriber\RateLimitSubscriber;
use MyDashboard\Shared\Http\ProblemJsonResponse;
use MyDashboard\Shared\Security\JwtUser;
use Psr\Log\LoggerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\EventDispatcher\EventSubscriberInterface;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Event\ExceptionEvent;
use Symfony\Component\HttpKernel\Event\RequestEvent;
use Symfony\Component\HttpKernel\Event\ResponseEvent;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;
use Symfony\Component\HttpKernel\KernelEvents;
use Symfony\Component\HttpKernel\Profiler\Profiler;
use Symfony\Component\RateLimiter\RateLimiterFactory;
use Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorageInterface;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;
use Symfony\Component\Serializer\Exception\ExtraAttributesException;
use MyDashboard\Shared\Validation\Violation;

/**
 * Transport level rules of /dashboard/settings/ai-integrations* (W9, SR-9, SR-12, SR-13, SR-8):
 *  - EVERY response (also 401/403/4xx/5xx) carries `Cache-Control: no-store` and `Pragma: no-cache`;
 *  - PUT needs `Content-Type: application/json` (415 otherwise: no simple cross-site form can write a key);
 *  - PUT and DELETE need the `X-Instance-Id` header (400): a non-standard header forces a CORS preflight;
 *  - write limiter keyed `instanceId:userId` (not the IP) and a second one per instance, read limiter per user: 429 problem+json;
 *  - the profiler never records these requests (it would keep the request body, i.e. the key);
 *  - unknown JSON fields (mass assignment attempts) answer 422 without echoing the field names;
 *  - an authorization failure is logged to the `security` channel (user, instance, method: no body, no key).
 *
 * Runs after the firewall (8) and the instance check (4): only authenticated, authorized requests spend a limiter token.
 */
final class AiIntegrationRequestSubscriber implements EventSubscriberInterface
{
    public const PATH_PREFIX = '/dashboard/settings/ai-integrations';

    public function __construct(
        private readonly RateLimiterFactory $aiIntegrationWriteUserLimiter,
        private readonly RateLimiterFactory $aiIntegrationWriteInstanceLimiter,
        private readonly RateLimiterFactory $aiIntegrationReadUserLimiter,
        private readonly TokenStorageInterface $tokenStorage,
        #[Autowire(service: 'monolog.logger.security')]
        private readonly LoggerInterface $securityLogger,
        private readonly ?Profiler $profiler = null,
    ) {
    }

    public static function getSubscribedEvents(): array
    {
        return [
            KernelEvents::REQUEST => [['disableProfiler', 4096], ['onKernelRequest', 3]],
            KernelEvents::RESPONSE => ['onKernelResponse', -1024],
            KernelEvents::EXCEPTION => ['onKernelException', 16],
        ];
    }

    public static function matches(Request $request): bool
    {
        $path = rtrim($request->getPathInfo(), '/');

        return $path === self::PATH_PREFIX || str_starts_with($path, self::PATH_PREFIX . '/');
    }

    public function disableProfiler(RequestEvent $event): void
    {
        if ($event->isMainRequest() && self::matches($event->getRequest())) {
            $this->profiler?->disable();
        }
    }

    public function onKernelRequest(RequestEvent $event): void
    {
        $request = $event->getRequest();
        if (!$event->isMainRequest() || !self::matches($request) || $request->isMethod('OPTIONS')) {
            return;
        }

        $user = $this->tokenStorage->getToken()?->getUser();
        if (!$user instanceof JwtUser) {
            return; // the firewall answers 401
        }

        $write = $request->isMethod('PUT') || $request->isMethod('DELETE');
        if ($write) {
            if ($request->isMethod('PUT') && !$this->isJson($request)) {
                $event->setResponse(new ProblemJsonResponse(Response::HTTP_UNSUPPORTED_MEDIA_TYPE, 'Content-Type must be application/json.', null, ['code' => 'unsupported_media_type']));

                return;
            }
            if (trim((string) $request->headers->get(InstanceRequestListener::HEADER)) === '') {
                $event->setResponse(new ProblemJsonResponse(Response::HTTP_BAD_REQUEST, 'Missing required X-Instance-Id header', null, ['code' => InstanceRequestListener::CODE_INSTANCE_REQUIRED]));

                return;
            }
        }

        $instanceId = (string) $request->attributes->get(InstanceRequestListener::ATTRIBUTE, '');
        // W9R-04: the user limiter first; a request it rejects must not spend the shared instance budget.
        $consumers = $write
            ? [
                fn () => $this->aiIntegrationWriteUserLimiter->create($instanceId . ':' . $user->getUserId())->consume(1),
                fn () => $this->aiIntegrationWriteInstanceLimiter->create($instanceId)->consume(1),
            ]
            : [fn () => $this->aiIntegrationReadUserLimiter->create($instanceId . ':' . $user->getUserId())->consume(1)];

        foreach ($consumers as $consume) {
            $limit = $consume();
            if (!$limit->isAccepted()) {
                $retryIn = max(1, $limit->getRetryAfter()->getTimestamp() - time());
                $this->securityLogger->warning('ai_integrations.rate_limited', ['user_id' => $user->getUserId(), 'instance_id' => $instanceId, 'method' => $request->getMethod()]);
                $event->setResponse(new ProblemJsonResponse(
                    Response::HTTP_TOO_MANY_REQUESTS,
                    'Rate limit exceeded. Please slow down.',
                    null,
                    ['code' => 'rate_limited', 'retryAfter' => $retryIn],
                    ['Retry-After' => (string) $retryIn],
                ));

                return;
            }
        }
    }

    public function onKernelResponse(ResponseEvent $event): void
    {
        if (!$event->isMainRequest() || !self::matches($event->getRequest())) {
            return;
        }

        $response = $event->getResponse();
        $response->headers->set('Cache-Control', 'no-store');
        $response->headers->set('Pragma', 'no-cache');
        $response->headers->remove('ETag');
        $response->headers->remove('Last-Modified');
    }

    public function onKernelException(ExceptionEvent $event): void
    {
        $request = $event->getRequest();
        if (!$event->isMainRequest() || !self::matches($request)) {
            return;
        }

        $exception = $event->getThrowable();
        for ($cause = $exception; $cause !== null; $cause = $cause->getPrevious()) {
            if ($cause instanceof ExtraAttributesException) {
                $event->setResponse(ProblemJsonResponse::validationFailed(Violation::exception('', 'The request contains unknown fields.')->getViolations()));

                return;
            }
        }
        $denied = $exception instanceof AccessDeniedException
            || ($exception instanceof HttpExceptionInterface && $exception->getStatusCode() === Response::HTTP_FORBIDDEN);
        $user = $this->tokenStorage->getToken()?->getUser();
        if (!$denied || !$user instanceof JwtUser) {
            return;
        }

        $this->securityLogger->warning('ai_integrations.access_denied', [
            'user_id' => $user->getUserId(),
            'instance_id' => RateLimitSubscriber::sanitizeInstanceId($request->headers->get(InstanceRequestListener::HEADER)),
            'method' => $request->getMethod(),
        ]);

        // W9R-06: the default message names the access_control expression (and so the permission); the client gets a fixed one.
        $event->setResponse(new ProblemJsonResponse(Response::HTTP_FORBIDDEN, 'Access denied.', null, ['code' => 'access_denied']));
    }

    private function isJson(Request $request): bool
    {
        $type = strtolower(trim(explode(';', (string) $request->headers->get('Content-Type'))[0]));

        return $type === 'application/json';
    }
}
