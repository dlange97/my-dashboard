<?php

declare(strict_types=1);

namespace App\Entity;

use App\Traits\HasInstanceId;
use Doctrine\DBAL\Types\Types;
use Doctrine\ORM\Mapping as ORM;
use MyDashboard\Shared\Doctrine\InstanceScope;
use MyDashboard\Shared\Doctrine\InstanceScoped;
use Symfony\Component\Validator\Constraints as Assert;

#[ORM\Entity]
#[ORM\Table(name: 'translation_group')]
#[ORM\UniqueConstraint(name: 'UNQ_TRANSLATION_GROUP_KEY', columns: ['translation_key'])]
#[InstanceScoped(InstanceScope::Global, reason: 'Global translation catalogue (unique translation_key).')]
#[ORM\HasLifecycleCallbacks]
class TranslationGroup
{
    use HasInstanceId;

    #[ORM\Id]
    #[ORM\GeneratedValue]
    #[ORM\Column(type: Types::INTEGER)]
    private ?int $id = null;

    #[ORM\Column(name: 'translation_key', type: Types::STRING, length: 200)]
    #[Assert\NotBlank(message: 'Translation key is required.')]
    #[Assert\Length(max: 200)]
    private string $translationKey = '';

    #[ORM\Column(type: Types::DATETIME_IMMUTABLE)]
    private ?\DateTimeImmutable $createdAt = null;

    #[ORM\Column(type: Types::DATETIME_IMMUTABLE)]
    private ?\DateTimeImmutable $updatedAt = null;

    public function getId(): ?int
    {
        return $this->id;
    }

    public function getTranslationKey(): string
    {
        return $this->translationKey;
    }

    public function setTranslationKey(string $translationKey): static
    {
        $this->translationKey = trim($translationKey);

        return $this;
    }

    public function getCreatedAt(): ?\DateTimeImmutable
    {
        return $this->createdAt;
    }

    public function getUpdatedAt(): ?\DateTimeImmutable
    {
        return $this->updatedAt;
    }

    #[ORM\PrePersist]
    public function onPrePersist(): void
    {
        $now = new \DateTimeImmutable();
        $this->createdAt ??= $now;
        $this->updatedAt = $now;
    }

    #[ORM\PreUpdate]
    public function onPreUpdate(): void
    {
        $this->updatedAt = new \DateTimeImmutable();
    }
}
