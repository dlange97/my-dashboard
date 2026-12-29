<?php

declare(strict_types=1);

namespace MyDashboard\Shared\OpenApi;

use OpenApi\Attributes as OA;

/**
 * `X-Instance-Id` request header (contract K4). Optional when the JWT carries exactly one
 * instance; otherwise required (400), and it must belong to the JWT `instances` claim (403).
 */
#[\Attribute(\Attribute::TARGET_METHOD | \Attribute::TARGET_CLASS | \Attribute::IS_REPEATABLE)]
final class InstanceHeader extends OA\HeaderParameter
{
    public function __construct()
    {
        parent::__construct(
            name: 'X-Instance-Id',
            description: 'Instance (tenant) ID; must be one of the JWT `instances`. May be omitted when the user has exactly one instance.',
            required: false,
            schema: new OA\Schema(type: 'string'),
        );
    }
}
