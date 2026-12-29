<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Sharing;

use MyDashboard\Shared\Http\ProblemHttpException;

/** SR-C21: decides whether a user may receive a share of a resource of the given instance. */
interface ShareTargetVerifierInterface
{
    /**
     * Returns normally only for an active member of $instanceId. Never grants when the answer is unknown.
     *
     * @return string|null the member's display name when auth-service reports one (checklist participants, A1)
     *
     * @throws ProblemHttpException 422 `share_target_invalid` or 503 `auth_unavailable`
     */
    public function assertCanReceive(string $userId, ?string $instanceId): ?string;
}
