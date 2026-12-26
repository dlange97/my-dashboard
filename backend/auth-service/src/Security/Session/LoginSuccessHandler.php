<?php

declare(strict_types=1);

namespace App\Security\Session;

use App\Entity\User;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\Security\Core\Authentication\Token\TokenInterface;
use Symfony\Component\Security\Http\Authentication\AuthenticationSuccessHandlerInterface;

/**
 * POST /auth/login success: starts a new session (contract K1).
 * Web: `{ user }` + cookies. Mobile: `{ user, token, refresh_token }`.
 */
final readonly class LoginSuccessHandler implements AuthenticationSuccessHandlerInterface
{
    public function __construct(private AuthSessionService $sessions)
    {
    }

    public function onAuthenticationSuccess(Request $request, TokenInterface $token): Response
    {
        $user = $token->getUser();
        if (!$user instanceof User) {
            throw new \LogicException(sprintf('Expected %s, got %s.', User::class, get_debug_type($user)));
        }

        return $this->sessions->createResponse($request, $user, $this->sessions->start($user, $request));
    }
}
