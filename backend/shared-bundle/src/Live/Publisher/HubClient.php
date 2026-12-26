<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Live\Publisher;

/** POST of one update to the hub (form body, as the Mercure protocol defines it). */
interface HubClient
{
    /**
     * @param list<string> $topics
     *
     * @throws HubPublishException
     */
    public function publish(array $topics, string $data, string $id): void;
}
