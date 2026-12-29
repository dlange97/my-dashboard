<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Live;

/** What the live layer needs to know about one aggregate: no business data. */
final readonly class LiveResource
{
    /**
     * @param list<string> $sharedWith user ids the resource is shared with (owner excluded)
     */
    public function __construct(
        public string $type,
        public ?string $id,
        public ?string $instanceId,
        public ?string $ownerId,
        public array $sharedWith = [],
        public ?int $version = null,
    ) {
    }

    /** @return list<string> owner + shared, valid ids only */
    public function participants(): array
    {
        return self::ids(array_merge($this->ownerId !== null ? [$this->ownerId] : [], $this->sharedWith));
    }

    /**
     * @param array<mixed> $ids
     *
     * @return list<string>
     */
    public static function ids(array $ids): array
    {
        $out = [];
        foreach ($ids as $id) {
            if (is_string($id) && LiveTopic::isValidId($id)) {
                $out[$id] = true;
            }
        }

        return array_keys($out);
    }
}
