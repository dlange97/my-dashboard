<?php

declare(strict_types=1);

namespace App\Controller;

use App\Entity\User;
use App\Service\PermissionGuard;
use MyDashboard\Shared\Controller\AbstractSecurityLogController;
use MyDashboard\Shared\SecurityLog\SecurityLogService;
use Symfony\Bundle\SecurityBundle\Security;
use Symfony\Component\HttpKernel\Attribute\AsController;
use Symfony\Component\HttpKernel\Exception\AccessDeniedHttpException;
use Symfony\Component\Routing\Attribute\Route;

/** SEC-11: the log is global (all tenants), so only the platform operator (`platform.manage`) reads or clears it. */
#[AsController]
#[Route('/auth/admin/security-log', name: 'auth_security_log_')]
final class SecurityLogController extends AbstractSecurityLogController
{
    public function __construct(
        SecurityLogService $securityLogService,
        private readonly Security $security,
        private readonly PermissionGuard $permissionGuard,
    ) {
        parent::__construct($securityLogService);
    }

    protected function serviceName(): string
    {
        return 'auth';
    }

    protected function authorize(): void
    {
        $user = $this->security->getUser();
        if (!$user instanceof User) {
            throw new AccessDeniedHttpException('Forbidden.');
        }

        $this->permissionGuard->ensurePlatform($user);
    }
}
