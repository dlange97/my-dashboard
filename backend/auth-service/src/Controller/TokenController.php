<?php

declare(strict_types=1);

namespace App\Controller;

use App\Dto\View\SessionView;
use App\Security\Session\AuthSessionService;
use App\Security\Session\InvalidRefreshTokenException;
use App\Security\Session\MixedTransportAuditor;
use App\Security\Session\SessionOriginPolicy;
use MyDashboard\Shared\Http\ProblemJsonResponse;
use MyDashboard\Shared\OpenApi\ProblemResponse;
use Nelmio\ApiDocBundle\Attribute\Model;
use Nelmio\ApiDocBundle\Attribute\Security;
use OpenApi\Attributes as OA;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Attribute\AsController;
use Symfony\Component\Routing\Attribute\Route;

/**
 * POST /auth/token/refresh (contract K1, SR-C27).
 *
 * Web: no body, refresh token ONLY from the `refresh_token` cookie (Path=/auth/token); a body is ignored.
 * Token client (`X-Client-Type: mobile` or `desktop`): refresh token ONLY from the body `{ "refresh_token": "..." }`;
 * cookies are ignored, so a script in the web origin cannot trade the httpOnly cookie for body tokens.
 * 200: same shape as login (new access + rotated refresh token).
 * 401: problem+json with a stable `code` (see InvalidRefreshTokenException); no tokens are issued.
 * The firewall for this path is disabled on purpose: an expired access token must not block the refresh.
 */
#[AsController]
final class TokenController
{
    private const DETAILS = [
        InvalidRefreshTokenException::CODE_MISSING              => 'No refresh token.',
        InvalidRefreshTokenException::CODE_INVALID              => 'Invalid or expired refresh token.',
        InvalidRefreshTokenException::CODE_EXPIRED              => 'The refresh token has expired. Sign in again.',
        InvalidRefreshTokenException::CODE_REVOKED              => 'The session was ended. Sign in again.',
        InvalidRefreshTokenException::CODE_REUSED               => 'The refresh token was already used; the session was ended. Sign in again.',
        InvalidRefreshTokenException::CODE_ACCOUNT_INACTIVE     => 'The account is not active.',
        InvalidRefreshTokenException::CODE_CLIENT_TYPE_MISMATCH => 'The session belongs to another client type.',
    ];

    private const WIPE_CODES = [
        InvalidRefreshTokenException::CODE_REVOKED,
        InvalidRefreshTokenException::CODE_REUSED,
        InvalidRefreshTokenException::CODE_ACCOUNT_INACTIVE,
    ];

    public function __construct(
        private readonly AuthSessionService $sessions,
        private readonly MixedTransportAuditor $mixedTransport,
        private readonly SessionOriginPolicy $originPolicy,
    ) {
    }

    #[Route('/auth/token/refresh', name: 'auth_token_refresh', methods: ['POST'])]
    #[Security(name: null)]
    #[OA\Post(
        summary: 'Refresh the session (contract K1)',
        description: 'Web: no body, refresh token only from the cookie (a body is ignored). Token clients (`X-Client-Type: mobile` or `desktop`): refresh token only from the body `refresh_token`; cookies are ignored. The refresh token is rotated; reuse revokes the family. A session started by one client type cannot be refreshed by another. Every 401 carries a stable `code`: `refresh_missing`, `refresh_invalid`, `refresh_expired`, `refresh_revoked`, `refresh_reused`, `account_inactive`, `client_type_mismatch`; no tokens are issued. Web 401 clears the session cookies, and with `refresh_revoked`, `refresh_reused` or `account_inactive` also carries `Clear-Site-Data: "storage"` (SR-C36: offline data is wiped), but only for a same-origin request (`Sec-Fetch-Site: same-origin` or an allowlisted `Origin`) that carries a session cookie (C-SEC-01); any other 401 has no Set-Cookie. 200 carries `refreshExpiresAt` (ISO 8601 UTC).',
        tags: ['Session'],
        requestBody: new OA\RequestBody(required: false, content: new OA\JsonContent(properties: [
            new OA\Property(property: 'refresh_token', type: 'string'),
        ])),
    )]
    #[OA\Parameter(name: 'X-Client-Type', in: 'header', required: false, description: '`mobile` or `desktop` = token client, tokens in the body (exact value; anything else is the web client).', schema: new OA\Schema(type: 'string', enum: ['mobile', 'desktop']))]
    #[OA\Response(response: 200, description: 'New tokens.', content: new OA\JsonContent(ref: new Model(type: SessionView::class)))]
    #[ProblemResponse(400, 'Malformed JSON body (token client).')]
    #[ProblemResponse(401, 'Session cannot be refreshed; see `code`.')]
    #[ProblemResponse(429)]
    public function refresh(Request $request): Response
    {
        $clientType = $this->sessions->clientType($request);
        $this->mixedTransport->inspect($request, $clientType, 'refresh');

        try {
            $refreshToken = $this->sessions->refreshTokenFromRequest($request);
        } catch (\JsonException) {
            return new ProblemJsonResponse(Response::HTTP_BAD_REQUEST, 'Invalid JSON body.');
        }

        if ($refreshToken === null) {
            return $this->unauthorized($request, $clientType->isTokenClient(), InvalidRefreshTokenException::CODE_MISSING);
        }

        try {
            $result = $this->sessions->refresh($refreshToken, $clientType);
        } catch (InvalidRefreshTokenException $e) {
            return $this->unauthorized($request, $clientType->isTokenClient(), $e->problemCode());
        }

        return $this->sessions->createResponse($request, $result->user, $result->tokens);
    }

    private function unauthorized(Request $request, bool $tokenClient, string $code): Response
    {
        $response = new ProblemJsonResponse(
            Response::HTTP_UNAUTHORIZED,
            self::DETAILS[$code] ?? self::DETAILS[InvalidRefreshTokenException::CODE_INVALID],
            null,
            ['code' => $code],
            ['Cache-Control' => 'no-store'],
        );
        // A token client never gets a cookie (not even a clearing one). The web session is cleared only for our own
        // front end (C-SEC-01): a cross-site POST must not sign the user out nor wipe the offline queue.
        if (!$tokenClient && $this->originPolicy->maySideEffect($request)) {
            $this->sessions->clearCookies($response);
            // SR-C36: a security decision ended the session: the browser drops the offline copy and queue at once.
            // Expiry or a missing cookie keeps them (the client retains the queue for the same user, P5).
            if (in_array($code, self::WIPE_CODES, true)) {
                $this->sessions->applyClearSiteData($response, AuthSessionService::CLEAR_SITE_DATA_REVOKED);
            }
        }

        return $response;
    }
}
