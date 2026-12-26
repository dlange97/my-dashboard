<?php

declare(strict_types=1);

namespace MyDashboard\Shared\OpenApi;

use OpenApi\Attributes as OA;

/** Documentation model of the K3 pagination block. */
#[OA\Schema(schema: 'Pagination', required: ['page', 'perPage', 'total', 'totalPages'])]
final class Pagination
{
    #[OA\Property(minimum: 1, example: 1)]
    public int $page;

    #[OA\Property(minimum: 1, maximum: 100, example: 50)]
    public int $perPage;

    #[OA\Property(minimum: 0, example: 3)]
    public int $total;

    #[OA\Property(minimum: 0, example: 1)]
    public int $totalPages;
}
