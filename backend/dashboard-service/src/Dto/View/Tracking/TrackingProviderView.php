<?php

declare(strict_types=1);

namespace App\Dto\View\Tracking;

use OpenApi\Attributes as OA;

/** State of one key in the order of use; never key material (OpenAPI only). */
#[OA\Schema(required: ['provider', 'label', 'paid', 'billable', 'configured', 'enabled', 'state', 'reason', 'retryAt', 'quota'])]
final class TrackingProviderView
{
    #[OA\Property(enum: ['gemini', 'openai', 'anthropic', 'tavily', 'exa', 'brave'])]
    public string $provider;
    public string $label;
    #[OA\Property(description: 'Calls are charged against the monthly limit.')]
    public bool $paid;
    #[OA\Property(description: 'The administrator may mark the account of this key as billed (or not).')]
    public bool $billable;
    public bool $configured;
    public bool $enabled;
    #[OA\Property(description: 'Without `tracking.manage` or `integrations.manage` only `ready`, `no_key` or `blocked`; `reason` and `retryAt` are then null.', enum: ['ready', 'no_key', 'disabled', 'model_not_allowed', 'blocked', 'quota_used', 'budget'])]
    public string $state;
    public ?string $reason;
    #[OA\Property(format: 'date-time')]
    public ?string $retryAt;
    #[OA\Property(description: 'Null without a call limit, without a key, and without `tracking.manage` or `integrations.manage`.')]
    public ?TrackingQuotaView $quota;
}
