<?php

declare(strict_types=1);

namespace MyDashboard\Shared\OpenApi;

use OpenApi\Attributes as OA;

/** 200/503 of `/<service>/ready` (readiness: database and broker reachable). */
#[\Attribute(\Attribute::TARGET_METHOD | \Attribute::IS_REPEATABLE)]
final class ReadyResponse extends OA\Response
{
    public function __construct(int $status = 200)
    {
        parent::__construct(
            response: $status,
            description: $status === 200 ? 'All dependencies are reachable.' : 'A dependency is unreachable (details in `checks`).',
            content: new OA\JsonContent(
                required: ['service', 'status', 'checks', 'time'],
                properties: [
                    new OA\Property(property: 'service', type: 'string'),
                    new OA\Property(property: 'status', type: 'string', enum: $status === 200 ? ['ok'] : ['fail']),
                    new OA\Property(
                        property: 'checks',
                        type: 'object',
                        additionalProperties: new OA\AdditionalProperties(type: 'string', enum: ['ok', 'fail']),
                    ),
                    new OA\Property(property: 'time', type: 'string', format: 'date-time'),
                ],
            ),
        );
    }
}
