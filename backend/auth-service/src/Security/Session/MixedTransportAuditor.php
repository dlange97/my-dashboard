<?php

declare(strict_types=1);

namespace App\Security\Session;

use Psr\Log\LoggerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\HttpFoundation\Request;

/**
 * W10-02 (SR-C27 detection): a token-client request (`X-Client-Type: mobile` or `desktop`) that carries the web session cookies.
 *
 * A real token client never receives Set-Cookie, so such a request comes practically only from a script running in
 * the web origin (XSS) that tries to trade the httpOnly cookie for body tokens. The request is still refused the
 * usual way (cookies are never read for a token client: 401 `refresh_missing`, logout ends nothing); this class only
 * leaves a trace in the security log channel. Never logs cookie values, tokens or the body.
 */
final readonly class MixedTransportAuditor
{
    public const EVENT = 'session_transport_mixed';

    private const SESSION_COOKIES = [AuthSessionService::REFRESH_COOKIE, AuthSessionService::ACCESS_COOKIE];

    public function __construct(
        #[Autowire(service: 'monolog.logger.security')] private LoggerInterface $securityLogger,
    ) {
    }

    /** @return bool true when the request mixed the transports (and was logged) */
    public function inspect(Request $request, SessionClientType $clientType, string $endpoint): bool
    {
        if (!$clientType->isTokenClient()) {
            return false;
        }

        $cookies = [];
        foreach (self::SESSION_COOKIES as $name) {
            if ($request->cookies->has($name)) {
                $cookies[] = $name;
            }
        }
        if ($cookies === []) {
            return false;
        }

        $this->securityLogger->warning(self::EVENT, [
            'event'      => self::EVENT,
            'endpoint'   => $endpoint,
            'clientType' => $clientType->value,
            'cookies'    => $cookies, // names only
            'ip'         => $request->getClientIp(),
            'userAgent'  => substr((string) $request->headers->get('User-Agent', ''), 0, 200),
        ]);

        return true;
    }
}
