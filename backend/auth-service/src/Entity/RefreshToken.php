<?php

declare(strict_types=1);

namespace App\Entity;

use App\Repository\RefreshTokenRepository;
use Doctrine\DBAL\Types\Types;
use Doctrine\ORM\Mapping as ORM;

/**
 * Refresh token (contract K1). Only the SHA-256 hash of the token is stored.
 *
 * All tokens created by rotation share the `familyId` of the login session. A token is single use:
 * `usedAt` is set when it is rotated; presenting it again revokes the whole family.
 *
 * `clientType` (SR-C27) is the session transport the family was issued to (`web` = cookies, `mobile` = body);
 * every token of a family carries the same value. NULL only for tokens issued before W10: the family is bound
 * to the transport of its first refresh after the deploy (RefreshTokenManager::rotate).
 */
#[ORM\Entity(repositoryClass: RefreshTokenRepository::class)]
#[ORM\Table(name: 'refresh_token')]
#[ORM\UniqueConstraint(name: 'uniq_refresh_token_hash', columns: ['token_hash'])]
#[ORM\Index(name: 'idx_refresh_token_family', columns: ['family_id'])]
#[ORM\Index(name: 'idx_refresh_token_expires_at', columns: ['expires_at'])]
class RefreshToken
{
    #[ORM\Id]
    #[ORM\GeneratedValue]
    #[ORM\Column(type: Types::INTEGER)]
    private ?int $id = null;

    #[ORM\Column(type: Types::STRING, length: 64)]
    private string $tokenHash;

    #[ORM\Column(type: Types::STRING, length: 36)]
    private string $familyId;

    #[ORM\ManyToOne(targetEntity: User::class)]
    #[ORM\JoinColumn(name: 'user_id', referencedColumnName: 'id', nullable: false, onDelete: 'CASCADE')]
    private User $user;

    #[ORM\Column(type: Types::DATETIME_IMMUTABLE)]
    private \DateTimeImmutable $expiresAt;

    #[ORM\Column(type: Types::DATETIME_IMMUTABLE)]
    private \DateTimeImmutable $createdAt;

    #[ORM\Column(type: Types::DATETIME_IMMUTABLE, nullable: true)]
    private ?\DateTimeImmutable $usedAt = null;

    #[ORM\Column(type: Types::DATETIME_IMMUTABLE, nullable: true)]
    private ?\DateTimeImmutable $revokedAt = null;

    #[ORM\Column(type: Types::STRING, length: 16, nullable: true)]
    private ?string $clientType;

    public function __construct(
        string $tokenHash,
        string $familyId,
        User $user,
        \DateTimeImmutable $expiresAt,
        \DateTimeImmutable $createdAt,
        ?string $clientType = null,
    ) {
        $this->tokenHash  = $tokenHash;
        $this->familyId   = $familyId;
        $this->user       = $user;
        $this->expiresAt  = $expiresAt;
        $this->createdAt  = $createdAt;
        $this->clientType = $clientType;
    }

    public function getId(): ?int
    {
        return $this->id;
    }

    public function getTokenHash(): string
    {
        return $this->tokenHash;
    }

    public function getFamilyId(): string
    {
        return $this->familyId;
    }

    public function getUser(): User
    {
        return $this->user;
    }

    public function getExpiresAt(): \DateTimeImmutable
    {
        return $this->expiresAt;
    }

    public function getCreatedAt(): \DateTimeImmutable
    {
        return $this->createdAt;
    }

    public function getUsedAt(): ?\DateTimeImmutable
    {
        return $this->usedAt;
    }

    public function getRevokedAt(): ?\DateTimeImmutable
    {
        return $this->revokedAt;
    }

    /** `web`, `mobile` or NULL (issued before W10, transport unknown). */
    public function getClientType(): ?string
    {
        return $this->clientType;
    }

    public function isExpired(\DateTimeImmutable $now): bool
    {
        return $this->expiresAt <= $now;
    }
}
