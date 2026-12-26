<?php

declare(strict_types=1);

namespace App\Controller;

use MyDashboard\Shared\Controller\AbstractSecurityLogController;
use Symfony\Component\HttpKernel\Attribute\AsController;
use Symfony\Component\Routing\Attribute\Route;

#[AsController]
#[Route('/events/admin/security-log', name: 'events_security_log_')]
final class SecurityLogController extends AbstractSecurityLogController
{
    protected function serviceName(): string
    {
        return 'events';
    }
}
