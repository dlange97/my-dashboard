<?php

declare(strict_types=1);

namespace App\Entity;

use App\Ai\AiProvider;
use App\Repository\AiIntegrationRepository;
use Doctrine\ORM\Mapping as ORM;
use Symfony\Component\Uid\Uuid;

/**
 * API key of an AI vendor for ONE instance (W9). The key is stored only as an AEAD ciphertext (AiKeyCipher).
 *
 * Deliberately NOT SoftDeletableInterface (SR-21: deleting a secret is physical, no trash) and NOT HasInstanceId:
 * `instance_id` is NOT NULL (SR-3) and set once in the constructor, so a row without an owner cannot exist and
 * InstanceDoctrineListener has nothing to stamp. The `instanceId` field name keeps the `instance` SQL filter (K4) active.
 */
#[ORM\Entity(repositoryClass: AiIntegrationRepository::class)]
#[ORM\Table(name: 'ai_integration')]
#[ORM\UniqueConstraint(name: 'uniq_ai_integration_instance_provider', columns: ['instance_id', 'provider'])]
class AiIntegration
{
    #[ORM\Id]
    #[ORM\Column(type: 'string', length: 36)]
    private string $id;

    #[ORM\Column(type: 'string', length: 36, nullable: false)]
    private string $instanceId;

    #[ORM\Column(type: 'string', length: 16, enumType: AiProvider::class)]
    private AiProvider $provider;

    #[ORM\Column(type: 'string', length: 1024)]
    private string $apiKeyEncrypted;

    #[ORM\Column(type: 'string', length: 4)]
    private string $keyLast4;

    #[ORM\Column(type: 'boolean')]
    private bool $enabled = true;

    #[ORM\Column(type: 'string', length: 100, nullable: true)]
    private ?string $model = null;

    #[ORM\Column(type: 'datetime_immutable')]
    private \DateTimeImmutable $createdAt;

    #[ORM\Column(type: 'datetime_immutable')]
    private \DateTimeImmutable $updatedAt;

    #[ORM\Column(type: 'string', length: 64, nullable: true)]
    private ?string $createdBy;

    #[ORM\Column(type: 'string', length: 64, nullable: true)]
    private ?string $updatedBy;

    public function __construct(string $instanceId, AiProvider $provider, string $apiKeyEncrypted, string $keyLast4, ?string $actorId)
    {
        $this->id = Uuid::v7()->toRfc4122();
        $this->instanceId = $instanceId;
        $this->provider = $provider;
        $this->apiKeyEncrypted = $apiKeyEncrypted;
        $this->keyLast4 = $keyLast4;
        $this->createdAt = $this->updatedAt = new \DateTimeImmutable();
        $this->createdBy = $this->updatedBy = $actorId;
    }

    public function getId(): string
    {
        return $this->id;
    }

    public function getInstanceId(): string
    {
        return $this->instanceId;
    }

    public function getProvider(): AiProvider
    {
        return $this->provider;
    }

    /** The ciphertext. Only AiKeyCipher and the re-encryption command read it. */
    public function getApiKeyEncrypted(): string
    {
        return $this->apiKeyEncrypted;
    }

    public function getKeyLast4(): string
    {
        return $this->keyLast4;
    }

    public function isEnabled(): bool
    {
        return $this->enabled;
    }

    public function getModel(): ?string
    {
        return $this->model;
    }

    public function getCreatedAt(): \DateTimeImmutable
    {
        return $this->createdAt;
    }

    public function getCreatedBy(): ?string
    {
        return $this->createdBy;
    }

    public function getUpdatedBy(): ?string
    {
        return $this->updatedBy;
    }

    public function getUpdatedAt(): \DateTimeImmutable
    {
        return $this->updatedAt;
    }

    public function replaceKey(string $apiKeyEncrypted, string $keyLast4, ?string $actorId): void
    {
        $this->apiKeyEncrypted = $apiKeyEncrypted;
        $this->keyLast4 = $keyLast4;
        $this->touch($actorId);
    }

    public function changeEnabled(bool $enabled, ?string $actorId): void
    {
        $this->enabled = $enabled;
        $this->touch($actorId);
    }

    public function changeModel(?string $model, ?string $actorId): void
    {
        $this->model = $model;
        $this->touch($actorId);
    }

    private function touch(?string $actorId): void
    {
        $this->updatedAt = new \DateTimeImmutable();
        $this->updatedBy = $actorId;
    }

    /**
     * Never dump the ciphertext (var_dump, dd, profiler).
     * @return array<string, mixed>
     */
    public function __debugInfo(): array
    {
        return ['id' => $this->id, 'instanceId' => $this->instanceId, 'provider' => $this->provider->value];
    }

    public function __serialize(): array
    {
        throw new \LogicException('An AI integration must never be serialized.');
    }
}
