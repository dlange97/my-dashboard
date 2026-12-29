<?php

declare(strict_types=1);

namespace MyDashboard\Shared\OpenApi;

use OpenApi\Attributes as OA;

/** `?perPage=M` (contract K3, at most 100; larger values are clamped). */
#[\Attribute(\Attribute::TARGET_METHOD | \Attribute::IS_REPEATABLE)]
final class PerPageQuery extends OA\QueryParameter
{
    public function __construct(int $default = 50)
    {
        parent::__construct(
            name: 'perPage',
            description: 'Page size, 1-100 (used together with `page`).',
            required: false,
            schema: new OA\Schema(type: 'integer', default: $default, maximum: 100, minimum: 1),
        );
    }
}
