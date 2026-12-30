<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Sharing;

use Lexik\Bundle\JWTAuthenticationBundle\TokenExtractor\TokenExtractorInterface;
use MyDashboard\Shared\EventListener\InstanceRequestListener;
use MyDashboard\Shared\Http\ProblemHttpException;
use MyDashboard\Shared\RequestId\RequestIdStorage;
use Psr\Log\LoggerInterface;
use Symfony\Component\DependencyInjection\Attribute\Target;
use Symfony\Component\HttpFoundation\RequestStack;
use Symfony\Contracts\HttpClient\Exception\ExceptionInterface as HttpClientException;
use Symfony\Contracts\HttpClient\HttpClientInterface;

/**
 * SR-C21 / SEC-15: a resource may be shared only with an ACTIVE user of the SAME instance as the resource.
 *
 * The owning service asks auth-service `GET /auth/users/exists/{id}` with the caller's own access token and
 * `X-Instance-Id` = the instance of the resource. auth-service checks the caller's membership in that instance
 * (InstanceRequestListener) and answers `{exists}` only for an active member of it.
 *
 * - Unknown, inactive and other-instance users get the SAME answer: 422 `share_target_invalid` (no oracle).
 * - Fail closed: any failure to get a definite answer (timeout, network, non-200, malformed body, no caller
 *   token) is 503 `auth_unavailable`, never a grant.
 *
 * Needs the scoped HTTP client `auth.client` (base_uri = AUTH_SERVICE_URL, short timeout, no redirects) and the
 * lexik chain token extractor (the caller's token comes from the Authorization header or the jwt_token cookie).
 */
final readonly class ShareTargetVerifier implements ShareTargetVerifierInterface
{
    public const CODE_INVALID = 'share_target_invalid';
    public const CODE_AUTH_UNAVAILABLE = 'auth_unavailable';
    public const PATH = '/auth/users/exists/';

    private const USER_ID_PATTERN = '/^[A-Za-z0-9_-]{1,64}\z/';
    private const RETRY_AFTER_SECONDS = '5';

    public function __construct(
        #[Target('auth.client')]
        private HttpClientInterface $authClient,
        private TokenExtractorInterface $tokenExtractor,
        private RequestStack $requestStack,
        private LoggerInterface $logger,
        private ?RequestIdStorage $requestIds = null,
    ) {
    }

    /**
     * @throws ProblemHttpException 422 `share_target_invalid` or 503 `auth_unavailable`
     */
    public function assertCanReceive(string $userId, ?string $instanceId): ?string
    {
        if (preg_match(self::USER_ID_PATTERN, $userId) !== 1 || $instanceId === null || $instanceId === '') {
            throw self::invalid();
        }

        $request = $this->requestStack->getMainRequest();
        $token   = $request !== null ? $this->tokenExtractor->extract($request) : false;
        if (!is_string($token) || $token === '') {
            $this->logger->warning('Share target check without a caller token; refused.', ['instanceId' => $instanceId]);

            throw self::unavailable();
        }

        $headers = [
            'Authorization'                  => 'Bearer ' . $token,
            InstanceRequestListener::HEADER  => $instanceId,
            'Accept'                         => 'application/json',
        ];
        $requestId = $this->requestIds?->get();
        if ($requestId !== null) {
            $headers['X-Request-Id'] = $requestId;
        }

        try {
            $response = $this->authClient->request('GET', self::PATH . rawurlencode($userId), [
                'headers'       => $headers,
                'max_redirects' => 0,
            ]);
            $status = $response->getStatusCode();
            $data   = $status === 200 ? $response->toArray(false) : null;
        } catch (HttpClientException $e) {
            $this->logger->warning('Share target check failed: auth-service unreachable.', [
                'instanceId' => $instanceId,
                'error'      => $e::class,
            ]);

            throw self::unavailable($e);
        }

        $exists = is_array($data) ? ($data['exists'] ?? null) : null;
        if (!is_bool($exists)) {
            $this->logger->warning('Share target check failed: unexpected auth-service answer.', [
                'instanceId' => $instanceId,
                'status'     => $status,
            ]);

            throw self::unavailable();
        }

        if (!$exists) {
            throw self::invalid();
        }

        $name = $data['displayName'] ?? null;

        return is_string($name) && $name !== '' ? mb_substr($name, 0, 200) : null;
    }

    private static function invalid(): ProblemHttpException
    {
        return ProblemHttpException::invalidField(
            'userId',
            'This user cannot receive the share.',
            self::CODE_INVALID,
        );
    }

    private static function unavailable(?\Throwable $previous = null): ProblemHttpException
    {
        return new ProblemHttpException(
            503,
            'The user directory is temporarily unavailable. Try again later.',
            self::CODE_AUTH_UNAVAILABLE,
            headers: ['Retry-After' => self::RETRY_AFTER_SECONDS],
            previous: $previous,
        );
    }
}
