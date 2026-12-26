<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Live;

use MyDashboard\Shared\Security\JwtUser;
use Symfony\Component\HttpFoundation\RequestStack;
use Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorageInterface;

/**
 * Who made the change (actorId, K30) and from which tab / process (originId, SR-L16). Both are optional: a console
 * command or a worker has neither, and an invalid `X-Client-Origin` is ignored (never an error).
 */
final readonly class LiveRequestContext
{
    public const ORIGIN_HEADER = 'X-Client-Origin';

    public function __construct(
        private TokenStorageInterface $tokenStorage,
        private RequestStack $requestStack,
    ) {
    }

    public function actorId(): ?string
    {
        $user = $this->tokenStorage->getToken()?->getUser();
        if ($user instanceof JwtUser) {
            $id = $user->getUserId();
        } elseif ($user !== null && method_exists($user, 'getId')) {
            $id = $user->getId();
        } else {
            return null;
        }

        return is_string($id) && LiveTopic::isValidId($id) ? $id : null;
    }

    public function originId(): ?string
    {
        $value = $this->requestStack->getMainRequest()?->headers->get(self::ORIGIN_HEADER);

        return LiveEnvelope::isValidOrigin($value) ? $value : null;
    }
}
