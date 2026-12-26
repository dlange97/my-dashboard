<?php

declare(strict_types=1);

namespace App\Security\Session;

use App\Entity\RefreshToken;
use App\Entity\User;
use App\Repository\RefreshTokenRepository;
use App\Service\JwtSessionTtlResolver;
use Psr\Clock\ClockInterface;
use Psr\Log\LoggerInterface;
use Ramsey\Uuid\Uuid;

/**
 * Issues, rotates and revokes refresh tokens (contract K1).
 *
 * - 256-bit random token, stored as SHA-256 hash only.
 * - Rotation on every use; the new token stays in the same family.
 * - Reuse of an already rotated token revokes the whole family (theft detection).
 * - Lifetime: JwtSessionSetting TTL (default 30 days), sliding with every rotation.
 * - SR-C27: the family remembers its client type (web / mobile / desktop); refresh through another transport is refused.
 */
final readonly class RefreshTokenManager
{
    private const TOKEN_BYTES = 32;
    private const MAX_TOKEN_LENGTH = 128;

    public function __construct(
        private RefreshTokenRepository $repository,
        private JwtSessionTtlResolver $ttlResolver,
        private ClockInterface $clock,
        private LoggerInterface $logger,
    ) {
    }

    public function issue(User $user, SessionClientType $clientType, ?string $familyId = null): IssuedRefreshToken
    {
        $now      = $this->clock->now();
        $plain    = bin2hex(random_bytes(self::TOKEN_BYTES));
        $familyId ??= Uuid::uuid4()->toString();
        $expires  = $now->modify(sprintf('+%d seconds', $this->ttlResolver->resolve()));

        $this->repository->save(new RefreshToken(self::hash($plain), $familyId, $user, $expires, $now, $clientType->value));

        return new IssuedRefreshToken($plain, $familyId, $expires);
    }

    /**
     * Rotates the token presented by a client of type $clientType (SR-C27).
     *
     * A family issued to another transport is refused with CLIENT_TYPE_MISMATCH and NOT rotated: the token
     * stays unused, the family stays valid for its own client (a misconfigured or forged `X-Client-Type`
     * must neither log the user out nor yield tokens). A family without a stored type (issued before W10)
     * is bound to $clientType by this rotation.
     *
     * @throws InvalidRefreshTokenException
     */
    public function rotate(string $plainToken, SessionClientType $clientType): RotatedRefreshToken
    {
        $token = $this->find($plainToken);
        $now   = $this->clock->now();

        if ($token->getRevokedAt() !== null) {
            throw new InvalidRefreshTokenException(InvalidRefreshTokenException::REVOKED);
        }

        if ($token->getUsedAt() !== null) {
            $this->revokeOnReuse($token, $now);
        }

        if ($token->isExpired($now)) {
            throw new InvalidRefreshTokenException(InvalidRefreshTokenException::EXPIRED);
        }

        $user = $token->getUser();
        if (!$user->isActive()) {
            $this->repository->revokeFamily($token->getFamilyId(), $now);
            throw new InvalidRefreshTokenException(InvalidRefreshTokenException::INACTIVE_USER);
        }

        $storedType = $token->getClientType();
        if ($storedType !== null && $storedType !== $clientType->value) {
            $this->logger->warning('Refresh token presented by another client type; refused without rotation.', [
                'familyId'   => $token->getFamilyId(),
                'userId'     => $user->getId(),
                'familyType' => $storedType,
                'clientType' => $clientType->value,
            ]);

            throw new InvalidRefreshTokenException(InvalidRefreshTokenException::CLIENT_TYPE_MISMATCH);
        }

        // Atomic check-and-set: a concurrent request that used the same token wins, this one is reuse.
        if (!$this->repository->markUsed($token, $now)) {
            $this->revokeOnReuse($token, $now);
        }

        return new RotatedRefreshToken($user, $this->issue($user, $clientType, $token->getFamilyId()));
    }

    /** Revokes the family of the given token. Unknown tokens are ignored (logout is idempotent). */
    public function revoke(string $plainToken): void
    {
        try {
            $token = $this->find($plainToken);
        } catch (InvalidRefreshTokenException) {
            return;
        }

        $this->repository->revokeFamily($token->getFamilyId(), $this->clock->now());
    }

    public function revokeFamily(string $familyId): void
    {
        $this->repository->revokeFamily($familyId, $this->clock->now());
    }

    public static function hash(string $plainToken): string
    {
        return hash('sha256', $plainToken);
    }

    /** @throws InvalidRefreshTokenException */
    private function find(string $plainToken): RefreshToken
    {
        $plainToken = trim($plainToken);
        if ($plainToken === '' || strlen($plainToken) > self::MAX_TOKEN_LENGTH) {
            throw new InvalidRefreshTokenException(InvalidRefreshTokenException::UNKNOWN);
        }

        $token = $this->repository->findOneByHash(self::hash($plainToken));
        if ($token === null) {
            throw new InvalidRefreshTokenException(InvalidRefreshTokenException::UNKNOWN);
        }

        return $token;
    }

    /** @throws InvalidRefreshTokenException always */
    private function revokeOnReuse(RefreshToken $token, \DateTimeImmutable $now): never
    {
        $revoked = $this->repository->revokeFamily($token->getFamilyId(), $now);
        $this->logger->warning('Refresh token reuse detected; token family revoked.', [
            'familyId'      => $token->getFamilyId(),
            'userId'        => $token->getUser()->getId(),
            'revokedTokens' => $revoked,
        ]);

        throw new InvalidRefreshTokenException(InvalidRefreshTokenException::REUSED);
    }
}
