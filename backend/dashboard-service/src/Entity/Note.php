<?php

declare(strict_types=1);

namespace App\Entity;

use App\Repository\NoteRepository;
use App\Traits\HasInstanceId;
use App\Traits\TimestampableTrait;
use Doctrine\ORM\Mapping as ORM;
use MyDashboard\Shared\Live\LiveVersionTrait;
use MyDashboard\Shared\Live\LiveVersionedInterface;
use MyDashboard\Shared\SoftDelete\SoftDeletableInterface;
use MyDashboard\Shared\SoftDelete\SoftDeletableTrait;
use Symfony\Component\Validator\Constraints as Assert;

#[ORM\Entity(repositoryClass: NoteRepository::class)]
#[ORM\Table(name: 'note')]
#[ORM\Index(name: 'IDX_NOTE_OWNER', columns: ['owner_id'])]
#[ORM\Index(name: 'IDX_NOTE_INSTANCE', columns: ['instance_id'])]
#[ORM\Index(name: 'idx_note_deleted_at', columns: ['deleted_at'])]
#[ORM\HasLifecycleCallbacks]
class Note implements ShareableResourceInterface, SoftDeletableInterface, LiveVersionedInterface
{
    use SoftDeletableTrait;
    use HasInstanceId;
    use TimestampableTrait;
    use LiveVersionTrait;

    #[ORM\Id]
    #[ORM\Column(type: 'integer')]
    #[ORM\GeneratedValue(strategy: 'AUTO')]
    private ?int $id = null;

    #[ORM\Column(length: 500)]
    #[Assert\NotBlank]
    private ?string $title = null;

    #[ORM\Column(type: 'text')]
    private string $content = '';

    #[ORM\Column(type: 'string', length: 7, options: ['default' => '#fef3c7'])]
    private string $color = '#fef3c7';

    #[ORM\Column(type: 'string', length: 36, nullable: false)]
    private ?string $ownerId = null;

    /** @var array<mixed> JSON column: old rows are filtered in getSharedWithUserIds() */
    #[ORM\Column(type: 'json')]
    private array $sharedWithUserIds = [];


    public function getId(): ?int
    {
        return $this->id;
    }

    public function getTitle(): ?string
    {
        return $this->title;
    }

    public function setTitle(string $title): static
    {
        $this->title = $title;
        return $this;
    }

    public function getContent(): string
    {
        return $this->content;
    }

    public function setContent(string $content): static
    {
        $this->content = $content;
        return $this;
    }

    public function getColor(): string
    {
        return $this->color;
    }

    public function setColor(string $color): static
    {
        $this->color = $color;
        return $this;
    }

    public function getOwnerId(): ?string
    {
        return $this->ownerId;
    }

    public function setOwnerId(?string $ownerId): static
    {
        $this->ownerId = $ownerId;
        return $this;
    }

    /** @return list<string> */
    public function getSharedWithUserIds(): array
    {
        return array_values(array_unique(array_filter(
            $this->sharedWithUserIds,
            static fn(mixed $value): bool => is_string($value) && trim($value) !== '',
        )));
    }

    /** @param list<string> $userIds */
    public function setSharedWithUserIds(array $userIds): static
    {
        $normalized = [];
        foreach ($userIds as $userId) {
            $trimmed = trim((string) $userId);
            if ($trimmed === '') {
                continue;
            }
            if (!in_array($trimmed, $normalized, true)) {
                $normalized[] = $trimmed;
            }
        }

        $this->sharedWithUserIds = $normalized;

        return $this;
    }

    public function addSharedUserId(string $userId): static
    {
        $trimmed = trim($userId);
        if ($trimmed === '') {
            return $this;
        }

        $shared = $this->getSharedWithUserIds();
        if (!in_array($trimmed, $shared, true)) {
            $shared[] = $trimmed;
            $this->sharedWithUserIds = $shared;
        }

        return $this;
    }

    public function removeSharedUserId(string $userId): static
    {
        $trimmed = trim($userId);
        if ($trimmed === '') {
            return $this;
        }

        $this->sharedWithUserIds = array_values(array_filter(
            $this->getSharedWithUserIds(),
            static fn(string $existing): bool => $existing !== $trimmed,
        ));

        return $this;
    }
}
