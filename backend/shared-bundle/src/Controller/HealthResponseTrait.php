<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Controller;

use MyDashboard\Shared\Health\ReadinessChecker;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Response;

/**
 * Liveness (/<service>/health: the process serves PHP, no dependencies) and readiness
 * (/<service>/ready: database and broker reachable, 503 otherwise).
 */
trait HealthResponseTrait
{
    /**
     * @return array{service: string, status: string, time: string}
     */
    protected function createHealthPayload(string $serviceName): array
    {
        return [
            'service' => $serviceName,
            'status'  => 'ok',
            'time'    => (new \DateTimeImmutable())->format('c'),
        ];
    }

    protected function createReadinessResponse(string $serviceName, ReadinessChecker $readiness): JsonResponse
    {
        $result = $readiness->check();

        $response = new JsonResponse(
            [
                'service' => $serviceName,
                'status'  => $result['ready'] ? 'ok' : 'fail',
                'checks'  => $result['checks'],
                'time'    => (new \DateTimeImmutable())->format('c'),
            ],
            $result['ready'] ? Response::HTTP_OK : Response::HTTP_SERVICE_UNAVAILABLE,
        );
        $response->headers->set('Cache-Control', 'no-store');

        return $response;
    }
}
