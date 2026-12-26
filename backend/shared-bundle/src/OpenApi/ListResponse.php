<?php

declare(strict_types=1);

namespace MyDashboard\Shared\OpenApi;

use Nelmio\ApiDocBundle\Attribute\Model;
use OpenApi\Attributes as OA;

/**
 * 200 of a list endpoint with non-breaking pagination (contract K3): a plain array without
 * `page` (deprecated), `{items, pagination}` with `?page=N&perPage=M`.
 * Combine with `#[PageParameters]`-style query parameters: `#[PageQuery]` and `#[PerPageQuery]`.
 */
#[\Attribute(\Attribute::TARGET_METHOD | \Attribute::IS_REPEATABLE)]
final class ListResponse extends OA\Response
{
    /** @param class-string $model */
    public function __construct(string $model, string $description = 'List of items.', bool $pageOnly = false)
    {
        $envelope = new OA\Schema(
            type: 'object',
            required: ['items', 'pagination'],
            properties: [
                new OA\Property(property: 'items', type: 'array', items: new OA\Items(ref: new Model(type: $model))),
                new OA\Property(property: 'pagination', ref: new Model(type: Pagination::class)),
            ],
        );

        $schema = $pageOnly ? $envelope : new OA\Schema(oneOf: [
            new OA\Schema(type: 'array', items: new OA\Items(ref: new Model(type: $model))),
            $envelope,
        ]);

        parent::__construct(
            response: 200,
            description: $pageOnly
                ? $description . ' Always the `{items, pagination}` envelope.'
                : $description . ' Without `page`: plain array (deprecated). With `?page=N&perPage=M`: `{items, pagination}` (K3).',
            content: new OA\MediaType(mediaType: 'application/json', schema: $schema),
        );
    }
}
