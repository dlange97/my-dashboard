<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Controller;

use MyDashboard\Shared\OpenApi\Pagination;
use MyDashboard\Shared\OpenApi\PageQuery;
use MyDashboard\Shared\OpenApi\PerPageQuery;
use MyDashboard\Shared\OpenApi\ProblemResponse;
use MyDashboard\Shared\OpenApi\SecurityLogEntry;
use MyDashboard\Shared\SecurityLog\SecurityLogService;
use Nelmio\ApiDocBundle\Attribute\Model;
use OpenApi\Attributes as OA;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\Routing\Attribute\Route;

/**
 * Admin endpoints `/<service>/admin/security-log` shared by every service.
 *
 * A service extends this class with a class-level #[Route('/<service>/admin/security-log',
 * name: '<service>_security_log_')] and #[AsController], and returns its name from serviceName().
 * Access (SEC-11): the log is global (all tenants), so it needs the platform permission `platform.manage`,
 * enforced by access_control in each service (auth-service checks it in authorize()).
 */
#[OA\Tag(name: 'Security log')]
#[ProblemResponse(401)]
#[ProblemResponse(403)]
abstract class AbstractSecurityLogController
{
    public function __construct(private readonly SecurityLogService $securityLogService)
    {
    }

    abstract protected function serviceName(): string;

    /** Extra authorization hook (403 by throwing). The default relies on access_control. */
    protected function authorize(): void
    {
    }

    #[Route('', name: 'index', methods: ['GET'])]
    #[OA\Get(summary: 'Rate-limit / security log of this service', description: 'Requires `platform.manage`. Always paginated.')]
    #[PageQuery]
    #[PerPageQuery]
    #[OA\Response(response: 200, description: 'Page of log entries. `total/page/perPage/pages` are kept for compatibility; `pagination` is the K3 block.', content: new OA\JsonContent(
        required: ['service', 'items', 'pagination'],
        properties: [
            new OA\Property(property: 'service', type: 'string'),
            new OA\Property(property: 'items', type: 'array', items: new OA\Items(ref: new Model(type: SecurityLogEntry::class))),
            new OA\Property(property: 'pagination', ref: new Model(type: Pagination::class)),
            new OA\Property(property: 'total', type: 'integer', deprecated: true),
            new OA\Property(property: 'page', type: 'integer', deprecated: true),
            new OA\Property(property: 'perPage', type: 'integer', deprecated: true),
            new OA\Property(property: 'pages', type: 'integer', deprecated: true),
        ],
    ))]
    public function index(Request $request): JsonResponse
    {
        $this->authorize();
        $page    = (int) $request->query->get('page', 1);
        $perPage = (int) $request->query->get('perPage', 50);

        return new JsonResponse(
            $this->securityLogService->getPaginatedList($page, $perPage, $this->serviceName()),
        );
    }

    #[Route('/clear', name: 'clear', methods: ['DELETE'])]
    #[OA\Delete(summary: 'Clear the security log of this service', description: 'Requires `platform.manage`.')]
    #[OA\Response(response: 200, description: 'Number of deleted entries.', content: new OA\JsonContent(
        required: ['deleted'],
        properties: [new OA\Property(property: 'deleted', type: 'integer')],
    ))]
    public function clear(): JsonResponse
    {
        $this->authorize();

        return new JsonResponse(['deleted' => $this->securityLogService->clear()]);
    }
}
