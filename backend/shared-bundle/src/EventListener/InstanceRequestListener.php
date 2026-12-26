<?php

declare(strict_types=1);

namespace MyDashboard\Shared\EventListener;

use Doctrine\ORM\EntityManagerInterface;
use Doctrine\Persistence\ManagerRegistry;
use MyDashboard\Shared\Doctrine\InstanceFilter;
use MyDashboard\Shared\Http\ProblemJsonResponse;
use MyDashboard\Shared\Security\InstanceMemberInterface;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Event\RequestEvent;
use Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorageInterface;

/**
 * Resolves and verifies the instance (tenant) of every request (contract K4).
 *
 * - The instance comes from the `X-Instance-Id` header or the `instance_id` query parameter.
 * - For an authenticated user it MUST belong to the user's instances (JWT `instances` claim),
 *   otherwise 403. Without the header, a user with exactly one instance gets that instance.
 * - After verification the instance ID is stored in the request attribute `instanceId` and the
 *   Doctrine SQL filter `instance` is enabled (when the service configures it).
 * - Unauthenticated requests on public, non-bypassed paths keep the legacy behaviour: the header
 *   is required (400) and stored, but the SQL filter is NOT enabled (nothing was verified).
 * - Paths starting with a prefix from $bypassPaths are not touched at all.
 *
 * Must run AFTER the security firewall (kernel.request priority < 8), so the token is available.
 * CLI commands and the Messenger worker never dispatch kernel.request: the filter stays disabled.
 */
readonly class InstanceRequestListener
{
    public const ATTRIBUTE = 'instanceId';
    public const HEADER = 'X-Instance-Id';
    public const QUERY_PARAMETER = 'instance_id';

    /** Stable `code` members of the problem+json errors below (clients match on them, not on `detail`). */
    public const CODE_INSTANCE_REQUIRED = 'instance_required';
    public const CODE_INSTANCE_ACCESS_DENIED = 'instance_access_denied';
    public const CODE_INSTANCE_MEMBERSHIP_MISSING = 'instance_membership_missing';

    /** @param list<string> $bypassPaths Path prefixes that do NOT require an instance ID */
    public function __construct(
        private array $bypassPaths = [],
        private ?TokenStorageInterface $tokenStorage = null,
        private ?ManagerRegistry $doctrine = null,
    ) {
    }

    public function onKernelRequest(RequestEvent $event): void
    {
        if (!$event->isMainRequest()) {
            return;
        }

        $request = $event->getRequest();
        $path    = $request->getPathInfo();

        foreach ($this->bypassPaths as $prefix) {
            if (str_starts_with($path, $prefix)) {
                return;
            }
        }

        $requested = $this->requestedInstanceId($request);
        $user      = $this->tokenStorage?->getToken()?->getUser();

        if (!$user instanceof InstanceMemberInterface) {
            if ($requested === null) {
                $event->setResponse($this->missingInstance());
                return;
            }

            $request->attributes->set(self::ATTRIBUTE, $requested);
            return;
        }

        $allowed = $user->getInstanceIds();
        if ($allowed === null) {
            $event->setResponse(new ProblemJsonResponse(
                Response::HTTP_UNAUTHORIZED,
                'The session token does not carry instance membership. Refresh the session.',
                null,
                ['code' => self::CODE_INSTANCE_MEMBERSHIP_MISSING],
            ));
            return;
        }

        if ($requested === null) {
            if (count($allowed) !== 1) {
                $event->setResponse($this->missingInstance());
                return;
            }
            $requested = $allowed[0];
        }

        if (!in_array($requested, $allowed, true)) {
            $event->setResponse(new ProblemJsonResponse(
                Response::HTTP_FORBIDDEN,
                'You do not have access to this instance.',
                null,
                ['code' => self::CODE_INSTANCE_ACCESS_DENIED],
            ));
            return;
        }

        $request->attributes->set(self::ATTRIBUTE, $requested);
        $this->enableInstanceFilter($requested);
    }

    private function requestedInstanceId(Request $request): ?string
    {
        $value = $request->headers->get(self::HEADER) ?? $request->query->get(self::QUERY_PARAMETER);
        if (!is_string($value)) {
            return null;
        }

        $value = trim($value);

        return $value === '' ? null : $value;
    }

    private function missingInstance(): Response
    {
        return new ProblemJsonResponse(Response::HTTP_BAD_REQUEST, 'Missing required X-Instance-Id header', null, ['code' => self::CODE_INSTANCE_REQUIRED]);
    }

    private function enableInstanceFilter(string $instanceId): void
    {
        if ($this->doctrine === null) {
            return;
        }

        foreach ($this->doctrine->getManagers() as $manager) {
            if (!$manager instanceof EntityManagerInterface) {
                continue;
            }
            if ($manager->getConfiguration()->getFilterClassName(InstanceFilter::NAME) === null) {
                continue;
            }

            $manager->getFilters()
                ->enable(InstanceFilter::NAME)
                ->setParameter(InstanceFilter::PARAMETER, $instanceId);
        }
    }
}
