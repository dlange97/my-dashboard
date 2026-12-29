<?php

declare(strict_types=1);

namespace MyDashboard\Shared\OpenApi;

use OpenApi\Attributes as OA;

/** `?page=N` (contract K3). Its presence switches a list endpoint to the `{items, pagination}` envelope. */
#[\Attribute(\Attribute::TARGET_METHOD | \Attribute::IS_REPEATABLE)]
final class PageQuery extends OA\QueryParameter
{
    public function __construct()
    {
        parent::__construct(
            name: 'page',
            description: 'Page number (1-based). When present the response is the `{items, pagination}` envelope.',
            required: false,
            schema: new OA\Schema(type: 'integer', default: 1, minimum: 1),
        );
    }
}
