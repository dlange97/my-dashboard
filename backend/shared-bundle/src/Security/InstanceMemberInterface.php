<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Security;

/**
 * Implemented by authenticated users that know which instances (tenants) they belong to.
 */
interface InstanceMemberInterface
{
    /**
     * @return list<string>|null list of instance IDs; null when membership is unknown
     *                           (e.g. an access token issued before the `instances` claim existed)
     */
    public function getInstanceIds(): ?array;
}
