<?php

declare(strict_types=1);

namespace App\Controller;

use MyDashboard\Shared\Controller\HealthResponseTrait;
use MyDashboard\Shared\Health\ReadinessChecker;
use MyDashboard\Shared\OpenApi\HealthResponse;
use MyDashboard\Shared\OpenApi\ReadyResponse;
use Nelmio\ApiDocBundle\Attribute\Security;
use OpenApi\Attributes as OA;
use Symfony\Bundle\FrameworkBundle\Controller\AbstractController;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\Routing\Attribute\Route;

#[OA\Tag(name: 'Health')]
#[Security(name: null)]
class HealthController extends AbstractController
{
    use HealthResponseTrait;

    /** Liveness: the PHP-FPM pool serves the application (no dependencies checked). */
    #[Route('/notification/health', name: 'notification_health', methods: ['GET'])]
    #[OA\Get(summary: 'Liveness probe', description: 'Public. No dependencies are checked.')]
    #[HealthResponse]
    public function health(): JsonResponse
    {
        return $this->json($this->createHealthPayload('notification-service'));
    }

    /** Readiness: database (and the AMQP broker, where used) reachable; 503 otherwise. */
    #[Route('/notification/ready', name: 'notification_ready', methods: ['GET'])]
    #[OA\Get(summary: 'Readiness probe', description: 'Public (restricted to private networks by nginx in production). Database and broker reachable.')]
    #[ReadyResponse(200)]
    #[ReadyResponse(503)]
    public function ready(ReadinessChecker $readiness): JsonResponse
    {
        return $this->createReadinessResponse('notification-service', $readiness);
    }
}
