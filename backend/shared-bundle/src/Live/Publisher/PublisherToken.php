<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Live\Publisher;

use MyDashboard\Shared\Live\Es256JwtSigner;

/**
 * Ephemeral publisher JWT (SR-L14): ES256 with the publisher key (live-publisher only), `exp` at most 60 s,
 * reused for at most 30 s, grant `publish` on `/i/*` and `/u/*` only (Mercure urlpattern). Never logged.
 */
final class PublisherToken
{
    public const TTL = 60;
    public const REUSE = 30;

    private ?string $token = null;
    private int $issuedAt = 0;

    public function __construct(
        private readonly Es256JwtSigner $signer,
        private readonly string $issuer,
        private readonly string $audience,
    ) {
    }

    public function get(?int $now = null): string
    {
        $now ??= time();
        if ($this->token !== null && $now - $this->issuedAt < self::REUSE) {
            return $this->token;
        }
        if ($this->issuer === '' || $this->audience === '') {
            throw new \LogicException('MERCURE_ISSUER and MERCURE_RESOURCE_IDENTIFIER must be configured.');
        }
        $this->issuedAt = $now;

        return $this->token = $this->signer->sign(self::claims($this->issuer, $this->audience, $now));
    }

    /** @return array<string, mixed> */
    public static function claims(string $issuer, string $audience, int $now): array
    {
        return [
            'iss' => $issuer,
            'aud' => $audience,
            'sub' => 'live-publisher',
            'iat' => $now,
            'exp' => $now + self::TTL,
            'jti' => bin2hex(random_bytes(16)),
            'authorization_details' => [[
                'type' => 'https://mercure.rocks/authorization-detail',
                'actions' => ['publish'],
                'topics' => [
                    ['match' => '/i/*', 'match_type' => 'urlpattern'],
                    ['match' => '/u/*', 'match_type' => 'urlpattern'],
                ],
            ]],
        ];
    }
}
