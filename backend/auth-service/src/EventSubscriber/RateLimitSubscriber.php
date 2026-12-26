<?php

declare(strict_types=1);

namespace App\EventSubscriber;

use MyDashboard\Shared\EventSubscriber\RateLimitSubscriber as BaseRateLimitSubscriber;
use Symfony\Component\HttpFoundation\Request;

final class RateLimitSubscriber extends BaseRateLimitSubscriber
{
    /**
     * FastCGI parameter set ONLY by the internal gateway listener (nginx :8081, not published, see
     * docker/nginx/*.conf). It is a server parameter, not a header: a client cannot send it.
     */
    public const INTERNAL_GATEWAY_PARAM = 'MYDASHBOARD_INTERNAL_GATEWAY';

    /** GET /auth/users/exists/{id} (UserManagementController::userExists, MyDashboard\Shared\Sharing\ShareTargetVerifier). */
    public const SHARE_TARGET_CHECK_PATH = '/auth/users/exists/';

    protected array $bypassPaths = [
        '/auth/health',
        '/auth/ready',
        '/auth/checkout',
    ];

    protected array $sensitivePaths = [
        // SEC-05: public instance lookup is limited like login (10/min/IP); it used to bypass the limiter.
        '/auth/instances/resolve',
        '/auth/login',
        '/auth/register',
        '/auth/request-access',
    ];

    /**
     * SR-C21: the share target check of dashboard/events arrives from ONE service address for all users, so a
     * per-IP bucket would let one user exhaust it for everybody (and sharing would then fail closed with 503).
     * Only that path and only through the internal listener: the calling service limits its own users.
     */
    protected function isExempt(Request $request): bool
    {
        return $request->server->get(self::INTERNAL_GATEWAY_PARAM) === '1'
            && str_starts_with($request->getPathInfo(), self::SHARE_TARGET_CHECK_PATH);
    }
}
