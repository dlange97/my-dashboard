<?php

declare(strict_types=1);

namespace App\Controller;

use App\Entity\User;
use App\Live\LiveTokenLimitException;
use App\Live\SubscriberTokenIssuer;
use App\Security\Session\AuthSessionService;
use App\Security\Session\MixedTransportAuditor;
use App\Security\Session\SessionOriginPolicy;
use MyDashboard\Shared\Http\ProblemJsonResponse;
use MyDashboard\Shared\OpenApi\ProblemResponse;
use OpenApi\Attributes as OA;
use Psr\Log\LoggerInterface;
use Symfony\Bundle\SecurityBundle\Security;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Attribute\AsController;
use Symfony\Component\RateLimiter\RateLimiterFactoryInterface;
use Symfony\Component\Routing\Attribute\Route;

/**
 * POST /auth/live/token: subscriber token for the Mercure hub (L2, SR-L02, SR-L06, D-L13, D-L14).
 *
 * - Web: only for a same-origin request (SessionOriginPolicy::isSameOrigin, as C-SEC-01). The token goes ONLY into
 *   the httpOnly cookie (`__Host-mercure_access_token`; `mercure_access_token` in dev/test), never into the body.
 * - Token clients (`X-Client-Type: mobile` or `desktop`): the token ONLY in the body, never a cookie (L1P-10). The
 *   request must authenticate with `Authorization: Bearer`; a token client riding on the web cookie (a script in the
 *   web origin) is refused and logged (SR-C27, W10-02).
 * - Limits: 10 per minute per user (token bucket, burst 10) on top of the general per-IP API limit; at most 8 valid
 *   tokens per user (D-L14). 429 with Retry-After.
 * - An inactive account gets 401 and no token (SR-L02); the firewall's UserChecker refuses it first.
 */
#[AsController]
final class LiveTokenController
{
    public const CODE_ORIGIN = 'origin_not_allowed';
    public const CODE_BEARER_REQUIRED = 'bearer_required';
    public const CODE_INACTIVE = 'account_inactive';
    public const CODE_RATE_LIMITED = 'rate_limited';
    public const CODE_TOKEN_LIMIT = 'live_token_limit';

    public function __construct(
        private readonly Security $security,
        private readonly SubscriberTokenIssuer $issuer,
        private readonly AuthSessionService $sessions,
        private readonly SessionOriginPolicy $originPolicy,
        private readonly MixedTransportAuditor $mixedTransport,
        #[Autowire(service: 'limiter.live_token')] private readonly RateLimiterFactoryInterface $limiter,
        #[Autowire(service: 'monolog.logger.security')] private readonly LoggerInterface $securityLogger,
        #[Autowire('%env(string:MERCURE_PUBLIC_URL)%')] private readonly string $hubUrl,
    ) {
    }

    #[Route('/auth/live/token', name: 'auth_live_token', methods: ['POST'])]
    #[OA\Post(
        summary: 'Subscriber token for live updates (Mercure hub)',
        description: 'No body. Web: same-origin requests only (`Sec-Fetch-Site: same-origin` or an allowlisted `Origin`), the token is set ONLY as the httpOnly cookie `__Host-mercure_access_token` (Path=/, Secure, SameSite=Strict, Max-Age = token lifetime; `mercure_access_token` without Secure in dev) and never returned in the body. Token clients (`X-Client-Type: mobile` or `desktop`, authenticated with `Authorization: Bearer`): the token is returned in the body as `token` and never set as a cookie. The token is valid for 600 s and lists exact topics only (`/u/{userId}`, `/i/{instanceId}/u/{userId}` for every instance of the user, `/i/{instanceId}/perm/users.view` and `/i/{instanceId}/perm/access-requests` when the role grants them), at most 16. Subscribe with `GET {hubUrl}?match=<topic>&match=...` (percent-encoded, nothing else in the query). Reuse a token while it has at least 120 s left. Limits: 10 per minute per user, at most 8 valid tokens per user; 429 with `Retry-After` and `code` `rate_limited` or `live_token_limit`.',
        tags: ['Session'],
    )]
    #[OA\Parameter(name: 'X-Client-Type', in: 'header', required: false, description: '`mobile` or `desktop` = token client, token in the body (exact value; anything else is the web client).', schema: new OA\Schema(type: 'string', enum: ['mobile', 'desktop']))]
    #[OA\Response(response: 200, description: 'Token issued.', content: new OA\JsonContent(
        required: ['hubUrl', 'expiresAt', 'topics'],
        properties: [
            new OA\Property(property: 'hubUrl', type: 'string', example: '/.well-known/mercure'),
            new OA\Property(property: 'expiresAt', type: 'string', format: 'date-time', example: '2026-12-26T10:10:00Z'),
            new OA\Property(property: 'topics', type: 'array', items: new OA\Items(type: 'string'), maxItems: 16),
            new OA\Property(property: 'token', type: 'string', description: 'Token clients only; never present for the web client.'),
        ],
    ))]
    #[ProblemResponse(401, 'Not signed in, inactive account (`account_inactive`), or a token client without a bearer token (`bearer_required`).')]
    #[ProblemResponse(403, 'Web request that is not same-origin (`origin_not_allowed`).')]
    #[ProblemResponse(429, 'Too many requests (`rate_limited`) or too many valid tokens (`live_token_limit`).')]
    public function issue(Request $request): Response
    {
        $user = $this->security->getUser();
        if (!$user instanceof User) {
            return $this->problem(Response::HTTP_UNAUTHORIZED, 'Authentication required.', 'unauthorized');
        }
        if (!$user->isActive()) {
            $this->refused($request, self::CODE_INACTIVE);

            return $this->problem(Response::HTTP_UNAUTHORIZED, 'The account is not active.', self::CODE_INACTIVE);
        }

        $clientType = $this->sessions->clientType($request);
        if ($clientType->isTokenClient()) {
            $this->mixedTransport->inspect($request, $clientType, 'live_token');
            if (!$this->hasBearer($request)) {
                $this->refused($request, self::CODE_BEARER_REQUIRED);

                return $this->problem(Response::HTTP_UNAUTHORIZED, 'Token clients must authenticate with a bearer token.', self::CODE_BEARER_REQUIRED);
            }
        } elseif (!$this->originPolicy->isSameOrigin($request)) {
            $this->refused($request, self::CODE_ORIGIN);

            return $this->problem(Response::HTTP_FORBIDDEN, 'Request not allowed from this origin.', self::CODE_ORIGIN);
        }

        $limit = $this->limiter->create((string) $user->getId())->consume();
        if (!$limit->isAccepted()) {
            $this->refused($request, self::CODE_RATE_LIMITED);

            return $this->tooMany(max(1, $limit->getRetryAfter()->getTimestamp() - time()), self::CODE_RATE_LIMITED);
        }

        try {
            $issued = $this->issuer->issue($user);
        } catch (LiveTokenLimitException $e) {
            $this->refused($request, self::CODE_TOKEN_LIMIT);

            return $this->tooMany($e->retryAfter, self::CODE_TOKEN_LIMIT);
        }

        $body = ['hubUrl' => $this->hubUrl, 'expiresAt' => $issued->expiresAtIso(), 'topics' => $issued->topics];
        if ($clientType->isTokenClient()) {
            $body['token'] = $issued->token;
        }
        $response = new JsonResponse($body);
        $response->headers->set('Cache-Control', 'no-store');
        if (!$clientType->isTokenClient()) {
            $this->sessions->applyLiveCookie($response, $issued->token, $issued->expiresAt);
        }

        return $response;
    }

    private function hasBearer(Request $request): bool
    {
        $header = $request->headers->get('Authorization');

        return is_string($header) && preg_match('/\ABearer \S+\z/', $header) === 1;
    }

    private function tooMany(int $retryAfter, string $code): Response
    {
        return $this->problem(Response::HTTP_TOO_MANY_REQUESTS, 'Too many live token requests. Try again later.', $code, ['Retry-After' => (string) $retryAfter]);
    }

    /** @param array<string, string> $headers */
    private function problem(int $status, string $detail, string $code, array $headers = []): Response
    {
        return new ProblemJsonResponse($status, $detail, null, ['code' => $code], ['Cache-Control' => 'no-store'] + $headers);
    }

    /** SR-L06: refusals go to the security log, without token values. */
    private function refused(Request $request, string $code): void
    {
        $this->securityLogger->warning('live_token_refused', [
            'event' => 'live_token_refused',
            'code' => $code,
            'clientType' => $this->sessions->clientType($request)->value,
            'ip' => $request->getClientIp(),
        ]);
    }
}
