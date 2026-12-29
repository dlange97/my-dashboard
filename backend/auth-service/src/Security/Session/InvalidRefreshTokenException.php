<?php

declare(strict_types=1);

namespace App\Security\Session;

/**
 * The refresh token cannot be used. Always mapped to 401 with a stable problem+json `code` (SR-C27f):
 * clients decide by the code whether to keep offline data (`refresh_expired`) or wipe it.
 */
final class InvalidRefreshTokenException extends \RuntimeException
{
    public const UNKNOWN = 'unknown';
    public const EXPIRED = 'expired';
    public const REVOKED = 'revoked';
    public const REUSED = 'reused';
    public const INACTIVE_USER = 'inactive_user';
    public const CLIENT_TYPE_MISMATCH = 'client_type_mismatch';

    /** Stable `code` of the 401 problem+json, per reason. */
    public const CODE_MISSING = 'refresh_missing';
    public const CODE_INVALID = 'refresh_invalid';
    public const CODE_EXPIRED = 'refresh_expired';
    public const CODE_REVOKED = 'refresh_revoked';
    public const CODE_REUSED = 'refresh_reused';
    public const CODE_ACCOUNT_INACTIVE = 'account_inactive';
    public const CODE_CLIENT_TYPE_MISMATCH = 'client_type_mismatch';

    private const CODES = [
        self::UNKNOWN              => self::CODE_INVALID,
        self::EXPIRED              => self::CODE_EXPIRED,
        self::REVOKED              => self::CODE_REVOKED,
        self::REUSED               => self::CODE_REUSED,
        self::INACTIVE_USER        => self::CODE_ACCOUNT_INACTIVE,
        self::CLIENT_TYPE_MISMATCH => self::CODE_CLIENT_TYPE_MISMATCH,
    ];

    public function __construct(public readonly string $reason)
    {
        parent::__construct('Invalid or expired refresh token.');
    }

    public function problemCode(): string
    {
        return self::CODES[$this->reason] ?? self::CODE_INVALID;
    }
}
