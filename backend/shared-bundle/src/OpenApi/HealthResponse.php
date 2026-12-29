<?php

declare(strict_types=1);

namespace MyDashboard\Shared\OpenApi;

use OpenApi\Attributes as OA;

/** 200 of `/<service>/health` (liveness, no dependencies checked). */
#[\Attribute(\Attribute::TARGET_METHOD)]
final class HealthResponse extends OA\Response
{
    public function __construct()
    {
        parent::__construct(
            response: 200,
            description: 'The service is alive.',
            content: new OA\JsonContent(
                required: ['service', 'status', 'time'],
                properties: [
                    new OA\Property(property: 'service', type: 'string', example: 'auth-service'),
                    new OA\Property(property: 'status', type: 'string', enum: ['ok']),
                    new OA\Property(property: 'time', type: 'string', format: 'date-time'),
                ],
            ),
        );
    }
}
