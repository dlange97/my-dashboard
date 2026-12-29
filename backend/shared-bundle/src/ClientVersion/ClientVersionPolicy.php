<?php

declare(strict_types=1);

namespace MyDashboard\Shared\ClientVersion;

use MyDashboard\Shared\Http\ProblemHttpException;
use Symfony\Component\HttpFoundation\Request;

/**
 * Minimum client version (SR-C32, F7a contract, `docs/pwa.md`).
 *
 * - `MIN_CLIENT_VERSION` (env, `MAJOR.MINOR.PATCH`; empty = no minimum) is announced in EVERY API response as
 *   `X-Min-Client-Version` (MinClientVersionSubscriber). A malformed value disables the minimum: a typo in the
 *   deployment config must not lock every client out (`docs/pwa.md` documents the format).
 * - Endpoints whose protocol may change (checklist sync and changes) call assertSupported(): a client must send
 *   `X-Client-Version`; missing, malformed or older than the minimum gives 426 `{code: client_outdated, minClientVersion}`.
 *   The client keeps its local queue and asks the user to update.
 */
final readonly class ClientVersionPolicy
{
    public const RESPONSE_HEADER = 'X-Min-Client-Version';
    public const REQUEST_HEADER = 'X-Client-Version';
    public const CODE_OUTDATED = 'client_outdated';

    private ?ClientVersion $minimum;

    public function __construct(string $minClientVersion = '')
    {
        $this->minimum = ClientVersion::tryParse(trim($minClientVersion));
    }

    public function minimum(): ?ClientVersion
    {
        return $this->minimum;
    }

    /** @throws ProblemHttpException 426 client_outdated */
    public function assertSupported(Request $request): void
    {
        if ($this->minimum === null) {
            return;
        }

        $header = $request->headers->get(self::REQUEST_HEADER);
        $client = ClientVersion::tryParse(is_string($header) ? $header : null);
        if ($client !== null && !$client->isOlderThan($this->minimum)) {
            return;
        }

        throw new ProblemHttpException(
            426,
            'This app version is no longer supported. Update the app; your offline changes are kept.',
            self::CODE_OUTDATED,
            headers: [self::RESPONSE_HEADER => $this->minimum->toString()],
            extra: ['minClientVersion' => $this->minimum->toString()],
        );
    }
}
