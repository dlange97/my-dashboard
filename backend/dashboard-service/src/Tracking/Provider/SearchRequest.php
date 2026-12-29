<?php

declare(strict_types=1);

namespace App\Tracking\Provider;

/** What leaves the server (SR-T21): type, filters, date and the country. No user, instance or other module data. */
final readonly class SearchRequest
{
    private const PROPERTY = ['flat' => 'mieszkanie', 'house' => 'dom', 'plot' => 'działka'];

    /** @param array<string, mixed> $filters normalized by TopicFilters */
    public function __construct(
        public string $type,
        public array $filters,
        public string $date,
    ) {
    }

    /** @return list<string> */
    public function domains(): array
    {
        /** @var list<string> $domains */
        $domains = $this->filters['domains'] ?? [];

        return $domains;
    }

    /** User message of a language model: data only, as JSON (SR-T02). */
    public function toJson(): string
    {
        return json_encode(
            ['type' => $this->type, 'filters' => $this->filters, 'today' => $this->date, 'country' => 'PL'],
            JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE,
        );
    }

    /** Query of a plain search API. */
    public function queryText(): string
    {
        $f = $this->filters;
        if ($this->type === 'custom') {
            /** @var list<string> $must */
            $must = $f['mustInclude'] ?? [];
            $query = trim((is_string($f['query'] ?? null) ? $f['query'] : '') . ' ' . implode(' ', $must));
        } else {
            $parts = [
                self::PROPERTY[$f['propertyType'] ?? 'flat'] ?? 'mieszkanie',
                ($f['deal'] ?? 'sale') === 'rent' ? 'na wynajem' : 'na sprzedaż',
                $f['city'] ?? '',
                $f['district'] ?? '',
            ];
            /** @var list<int> $rooms */
            $rooms = $f['rooms'] ?? [];
            if ($rooms !== []) {
                $parts[] = implode(' lub ', $rooms) . ' pokoje';
            }
            if (isset($f['areaMin'])) {
                $parts[] = 'od ' . $f['areaMin'] . ' m2';
            }
            if (isset($f['priceMax'])) {
                $parts[] = 'do ' . $f['priceMax'] . ' zł';
            }
            $query = implode(' ', array_filter($parts, static fn (mixed $p): bool => is_string($p) && $p !== ''));
        }

        return mb_substr($query, 0, 380);
    }
}
