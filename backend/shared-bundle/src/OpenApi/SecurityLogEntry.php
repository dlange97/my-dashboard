<?php

declare(strict_types=1);

namespace MyDashboard\Shared\OpenApi;

use OpenApi\Attributes as OA;

/** Documentation model of one rate-limit/security log entry (`/<service>/admin/security-log`). */
#[OA\Schema(schema: 'SecurityLogEntry', required: ['id', 'ip', 'path', 'method', 'isSensitive', 'createdAt'])]
final class SecurityLogEntry
{
    public int $id;
    public string $ip;
    public string $path;
    public string $method;
    public ?string $instanceId;
    public bool $isSensitive;
    public ?string $userAgent;
    #[OA\Property(example: '2026-12-15 10:00:00')]
    public string $createdAt;
}
