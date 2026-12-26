<?php

declare(strict_types=1);

namespace App\Controller;

use App\Dto\Input\ProfileUpdateInput;
use App\Dto\Input\RegisterInput;
use App\Dto\Input\RequestAccessInput;
use App\Dto\View\SessionView;
use App\Dto\View\UserView;
use App\Entity\User;
use App\Security\Session\AuthSessionService;
use App\Security\Session\MixedTransportAuditor;
use App\Security\Session\SessionOriginPolicy;
use App\Service\AccessRequestService;
use App\Service\PermissionGuard;
use App\Service\UserProfileService;
use App\Service\UserRegistrationService;
use App\Service\UserSerializer;
use Lexik\Bundle\JWTAuthenticationBundle\Services\JWTTokenManagerInterface;
use MyDashboard\Shared\Http\ProblemJsonResponse;
use MyDashboard\Shared\OpenApi\ProblemResponse;
use Nelmio\ApiDocBundle\Attribute\Model;
use Nelmio\ApiDocBundle\Attribute\Security;
use OpenApi\Attributes as OA;
use Symfony\Bundle\FrameworkBundle\Controller\AbstractController;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Attribute\MapRequestPayload;
use Symfony\Component\Routing\Attribute\Route;

#[Route('/auth', name: 'auth_')]
class AuthController extends AbstractController
{
    /** Same body for every outcome (K9: no instance enumeration). */
    public const REQUEST_ACCESS_MESSAGE = 'Access request sent successfully.';

    /** Header set by nginx from the host (`<sub>.mydashboard.*`); it overrides any client value. */
    public const SUBDOMAIN_HEADER = 'X-Subdomain';

    public function __construct(
        private readonly JWTTokenManagerInterface $jwtManager,
        private readonly PermissionGuard $permissionGuard,
        private readonly UserRegistrationService $registrationService,
        private readonly UserProfileService $profileService,
        private readonly AccessRequestService $accessRequestService,
        private readonly UserSerializer $userSerializer,
        private readonly AuthSessionService $sessions,
        private readonly MixedTransportAuditor $mixedTransport,
        private readonly SessionOriginPolicy $originPolicy,
    ) {
    }

    #[Route('/register', name: 'register', methods: ['POST'])]
    #[OA\Post(summary: 'Create an active account (administrator)', description: 'Requires `users.create`. Returns a JWT of the new user (legacy; prefer POST /auth/users).', tags: ['Users'])]
    #[OA\Response(response: 201, description: 'Created.', content: new OA\JsonContent(properties: [
        new OA\Property(property: 'message', type: 'string'),
        new OA\Property(property: 'token', type: 'string'),
        new OA\Property(property: 'user', ref: new Model(type: UserView::class)),
    ]))]
    #[ProblemResponse(400)]
    #[ProblemResponse(401)]
    #[ProblemResponse(403)]
    #[ProblemResponse(409)]
    #[ProblemResponse(422)]
    public function register(#[MapRequestPayload] RegisterInput $input): JsonResponse
    {
        /** @var User $currentUser */
        $currentUser = $this->getUser();
        $this->permissionGuard->ensure($currentUser, 'users.create');

        $user  = $this->registrationService->register($input->toArray());
        $token = $this->jwtManager->create($user);

        return $this->json([
            'message' => 'User registered successfully.',
            'token'   => $token,
            'user'    => $this->userSerializer->serialize($user),
        ], Response::HTTP_CREATED);
    }

    /**
     * Handled by the `json_login` firewall (LoginSuccessHandler); this action runs only when the
     * firewall did not authenticate the request.
     */
    #[Route('/login', name: 'login', methods: ['POST'])]
    #[Security(name: null)]
    #[OA\Post(
        summary: 'Sign in (contract K1)',
        tags: ['Session'],
        description: 'Web: tokens in httpOnly cookies. Token clients (`X-Client-Type: mobile` or `desktop`): `token` and `refresh_token` in the body. Rate limited.',
        requestBody: new OA\RequestBody(required: true, content: new OA\JsonContent(
            required: ['email', 'password'],
            properties: [
                new OA\Property(property: 'email', type: 'string', example: 'jane@example.com'),
                new OA\Property(property: 'password', type: 'string', format: 'password'),
            ],
        )),
    )]
    #[OA\Parameter(name: 'X-Client-Type', in: 'header', required: false, description: '`mobile` or `desktop` = token client, tokens in the body.', schema: new OA\Schema(type: 'string', enum: ['mobile', 'desktop']))]
    #[OA\Response(response: 200, description: 'Signed in.', content: new OA\JsonContent(ref: new Model(type: SessionView::class)))]
    #[ProblemResponse(400)]
    #[ProblemResponse(401)]
    #[ProblemResponse(429)]
    public function login(): JsonResponse
    {
        return new ProblemJsonResponse(Response::HTTP_UNAUTHORIZED, 'Invalid credentials.');
    }

    #[Route('/me', name: 'me', methods: ['GET'])]
    #[OA\Get(summary: 'Current user', tags: ['Session'])]
    #[OA\Response(response: 200, description: 'Current user.', content: new OA\JsonContent(properties: [
        new OA\Property(property: 'user', ref: new Model(type: UserView::class)),
    ]))]
    #[ProblemResponse(401)]
    public function me(): JsonResponse
    {
        /** @var User $user */
        $user = $this->getUser();

        return $this->json(['user' => $this->userSerializer->serialize($user)]);
    }

    #[Route('/validate', name: 'validate', methods: ['POST'])]
    #[OA\Post(summary: 'Validate the access token', tags: ['Session'])]
    #[OA\Response(response: 200, description: 'Token valid.', content: new OA\JsonContent(properties: [
        new OA\Property(property: 'valid', type: 'boolean', example: true),
        new OA\Property(property: 'user', ref: new Model(type: UserView::class)),
    ]))]
    #[ProblemResponse(401)]
    public function validateToken(): JsonResponse
    {
        /** @var User $user */
        $user = $this->getUser();

        return $this->json([
            'valid' => true,
            'user'  => $this->userSerializer->serialize($user),
        ]);
    }

    /**
     * K9: the instance comes from the host subdomain (nginx X-Subdomain); `subdomain` in the body is used
     * only on a host without one. Always 202 with the same body, also for an unknown instance.
     */
    #[Route('/request-access', name: 'request_access', methods: ['POST'])]
    #[Security(name: null)]
    #[OA\Post(
        summary: 'Request access to an instance (K9)',
        description: 'Public, rate limited (`api_sensitive`). The instance comes from the host subdomain; the `subdomain` field is used only when the host has none (localhost, app.*, mobile). Always 202 with the same body (no instance enumeration); only administrators of that instance are notified. 422 when no instance can be determined or a field is invalid.',
        tags: ['Access requests'],
    )]
    #[OA\Response(response: 202, description: 'Accepted (also for an unknown instance).', content: new OA\JsonContent(properties: [
        new OA\Property(property: 'message', type: 'string', example: self::REQUEST_ACCESS_MESSAGE),
    ]))]
    #[ProblemResponse(400)]
    #[ProblemResponse(422)]
    #[ProblemResponse(429)]
    public function requestAccess(#[MapRequestPayload] RequestAccessInput $input, Request $request): JsonResponse
    {
        $this->accessRequestService->sendRequest($input->toArray(), $request->headers->get(self::SUBDOMAIN_HEADER));

        return $this->json(['message' => self::REQUEST_ACCESS_MESSAGE], Response::HTTP_ACCEPTED);
    }

    #[Route('/me', name: 'me_update', methods: ['PATCH'])]
    #[OA\Patch(summary: 'Update own profile (only sent fields)', description: 'Language, names and dashboard layout (with `hidden` tiles, W4).', tags: ['Session'])]
    #[OA\Response(response: 200, description: 'Updated.', content: new OA\JsonContent(properties: [
        new OA\Property(property: 'user', ref: new Model(type: UserView::class)),
    ]))]
    #[ProblemResponse(400)]
    #[ProblemResponse(401)]
    #[ProblemResponse(422)]
    public function updateMe(#[MapRequestPayload] ProfileUpdateInput $input = new ProfileUpdateInput()): JsonResponse
    {
        /** @var User $user */
        $user = $this->getUser();

        $this->profileService->updateProfile($user, $input->toArray());

        return $this->json(['user' => $this->userSerializer->serialize($user)]);
    }

    /**
     * Ends the session (contract K1, SR-C27): revokes the refresh token family (token ONLY from the JSON body
     * `refresh_token` for mobile, ONLY from the `refresh_token` cookie for web) and clears the cookies.
     * Always 204, also for an unknown or missing token.
     */
    #[Route('/logout', name: 'logout', methods: ['POST'])]
    #[Security(name: null)]
    #[OA\Post(
        summary: 'Sign out (contract K1)',
        tags: ['Session'],
        description: 'Revokes the refresh token family (only body `refresh_token` for mobile, only the cookie for web) and, for web, clears the cookies and sends `Clear-Site-Data: "cache", "storage"` (SR-C35a: the browser drops the offline copy, queue and service worker of this origin). Web side effects apply only to a same-origin request (`Sec-Fetch-Site: same-origin` or an allowlisted `Origin`) carrying a session cookie (C-SEC-01: no CSRF logout); a token client (`mobile`, `desktop`) never gets Set-Cookie or Clear-Site-Data. Logout revokes the family whatever its client type (possession of the token = right to end the session, W10-06). Always 204.',
        requestBody: new OA\RequestBody(required: false, content: new OA\JsonContent(properties: [
            new OA\Property(property: 'refresh_token', type: 'string'),
        ])),
    )]
    #[OA\Parameter(name: 'X-Client-Type', in: 'header', required: false, description: '`mobile` or `desktop` = token client, refresh token from the body.', schema: new OA\Schema(type: 'string', enum: ['mobile', 'desktop']))]
    #[OA\Response(response: 204, description: 'Signed out.')]
    public function logout(Request $request): Response
    {
        $this->mixedTransport->inspect($request, $this->sessions->clientType($request), 'logout');

        try {
            $refreshToken = $this->sessions->refreshTokenFromRequest($request);
        } catch (\JsonException) {
            $refreshToken = null;
        }

        $this->sessions->end($refreshToken);

        $response = new Response(null, Response::HTTP_NO_CONTENT);
        // SR-C27d: a token client never gets Set-Cookie (it cannot end the web session in the same browser either).
        // C-SEC-01: the browser is cleared only for a same-origin request with a session cookie, never for CSRF.
        if (!$this->sessions->isTokenClient($request) && $this->originPolicy->maySideEffect($request)) {
            $this->sessions->clearCookies($response);
            $this->sessions->applyClearSiteData($response);
        }

        return $response;
    }
}
