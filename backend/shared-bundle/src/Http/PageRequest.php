<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Http;

use Symfony\Component\HttpFoundation\Request;

/**
 * `?page=N&perPage=M` (contract K3: perPage <= 100) and the `{items, pagination}` envelope.
 */
final readonly class PageRequest
{
    public const MAX_PER_PAGE = 100;

    public function __construct(
        public int $page = 1,
        public int $perPage = 50,
    ) {
    }

    public static function fromRequest(Request $request, int $defaultPerPage = 50): self
    {
        $page = max(1, (int) $request->query->get('page', 1));
        $perPage = min(self::MAX_PER_PAGE, max(1, (int) $request->query->get('perPage', $defaultPerPage)));

        return new self($page, $perPage);
    }

    /** K3: null when the client did not ask for a page (`page` absent): the legacy plain array applies. */
    public static function fromQuery(Request $request, int $defaultPerPage = 50): ?self
    {
        return $request->query->has('page') ? self::fromRequest($request, $defaultPerPage) : null;
    }

    /**
     * K3 (non-breaking): without `page` the full list (deprecated plain array), with
     * `?page=N&perPage=M` the `{items, pagination}` envelope over the same list.
     *
     * @template T
     * @param list<T>                    $items
     * @param (callable(T): mixed)|null $serialize applied only to the returned items
     * @return list<mixed>|array{items: list<mixed>, pagination: array{page: int, perPage: int, total: int, totalPages: int}}
     */
    public static function listOrPage(Request $request, array $items, ?callable $serialize = null): array
    {
        $serialize ??= static fn(mixed $item): mixed => $item;
        $page = self::fromQuery($request);
        if ($page === null) {
            return array_map($serialize, $items);
        }

        return $page->envelope(
            array_map($serialize, array_slice($items, $page->offset(), $page->perPage)),
            count($items),
        );
    }

    public function offset(): int
    {
        return ($this->page - 1) * $this->perPage;
    }

    /**
     * @param list<mixed> $items
     * @return array{items: list<mixed>, pagination: array{page: int, perPage: int, total: int, totalPages: int}}
     */
    public function envelope(array $items, int $total): array
    {
        return [
            'items' => $items,
            'pagination' => [
                'page' => $this->page,
                'perPage' => $this->perPage,
                'total' => $total,
                'totalPages' => (int) ceil($total / $this->perPage),
            ],
        ];
    }
}
