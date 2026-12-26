<?php

declare(strict_types=1);

namespace App\Checklist;

use MyDashboard\Shared\Http\ProblemHttpException;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

/**
 * Opaque change-feed cursor (SR-C12): base64url(JSON) "." base64url(HMAC-SHA256). The key is derived from the
 * service secret with a purpose label (domain separation: the cursor key signs nothing else). A cursor is bound to
 * the user and the instance; a forged, foreign or malformed cursor is 400 `invalid_cursor`.
 *
 * State: mode `s` (snapshot: head seq, root kind/id, rank, last id) or `l` (log: seq, rank, last id inside an
 * expansion of row `seq + 1`), plus issuedAt (unix time) for the 90-day horizon.
 */
final class CursorCodec
{
    public const CODE_INVALID = 'invalid_cursor';
    private const MAX_LENGTH = 1024;

    private readonly string $key;

    public function __construct(#[Autowire('%kernel.secret%')] string $secret)
    {
        $this->key = hash_hmac('sha256', 'mydashboard/checklists/change-cursor/v1', $secret, true);
    }

    /** @param array<string, int|string|null> $state */
    public function encode(string $userId, string $instanceId, array $state, ?int $issuedAt = null): string
    {
        $payload = ['v' => 1, 'u' => $userId, 'i' => $instanceId, 't' => $issuedAt ?? time()] + $state;
        $json = json_encode($payload, JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES);

        return self::b64($json) . '.' . self::b64(hash_hmac('sha256', $json, $this->key, true));
    }

    /**
     * @return array<string, mixed>
     *
     * @throws ProblemHttpException 400 invalid_cursor
     */
    public function decode(string $cursor, string $userId, string $instanceId): array
    {
        if (strlen($cursor) > self::MAX_LENGTH || preg_match('/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\z/', $cursor) !== 1) {
            throw self::invalid();
        }
        [$body, $mac] = explode('.', $cursor, 2);
        $json = self::unb64($body);
        $given = self::unb64($mac);
        if ($json === null || $given === null || !hash_equals(hash_hmac('sha256', $json, $this->key, true), $given)) {
            throw self::invalid();
        }
        $state = json_decode($json, true);
        if (!is_array($state) || ($state['v'] ?? null) !== 1 || ($state['u'] ?? null) !== $userId || ($state['i'] ?? null) !== $instanceId || !is_int($state['t'] ?? null)) {
            throw self::invalid();
        }

        return $state;
    }

    private static function invalid(): ProblemHttpException
    {
        return new ProblemHttpException(400, 'The cursor is not valid for this user and instance.', self::CODE_INVALID);
    }

    private static function b64(string $raw): string
    {
        return rtrim(strtr(base64_encode($raw), '+/', '-_'), '=');
    }

    private static function unb64(string $text): ?string
    {
        $raw = base64_decode(strtr($text, '-_', '+/'), true);

        return $raw === false ? null : $raw;
    }
}
