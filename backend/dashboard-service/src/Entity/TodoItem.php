<?php

declare(strict_types=1);

namespace App\Entity;

use App\Entity\Checklist\ChecklistRun;
use App\Repository\TodoItemRepository;
use App\Traits\HasInstanceId;
use App\Traits\TimestampableTrait;
use Doctrine\ORM\Mapping as ORM;
use MyDashboard\Shared\Live\LiveVersionTrait;
use MyDashboard\Shared\Live\LiveVersionedInterface;
use MyDashboard\Shared\SoftDelete\SoftDeletableInterface;
use MyDashboard\Shared\SoftDelete\SoftDeletableTrait;
use Symfony\Component\Validator\Constraints as Assert;

#[ORM\Entity(repositoryClass: TodoItemRepository::class)]
#[ORM\Table(name: 'todo_item')]
#[ORM\Index(name: 'IDX_TODO_OWNER', columns: ['owner_id'])]
#[ORM\Index(name: 'idx_todo_item_instance', columns: ['instance_id'])]
#[ORM\Index(name: 'idx_todo_item_deleted_at', columns: ['deleted_at'])]
#[ORM\HasLifecycleCallbacks]
class TodoItem implements ShareableResourceInterface, SoftDeletableInterface, LiveVersionedInterface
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
    private ?string $text = null;

    #[ORM\Column(type: 'boolean', options: ['default' => false])]
    private bool $done = false;

    #[ORM\Column(type: 'date_immutable', nullable: true)]
    private ?\DateTimeImmutable $dueDate = null;

    #[ORM\Column(type: 'string', length: 36, nullable: true)]
    private ?string $ownerId = null;

    /** @var array<mixed> JSON column: old rows are filtered in getSharedWithUserIds() */
    #[ORM\Column(type: 'json')]
    private array $sharedWithUserIds = [];

    /** Attached shopping list; grants no access to it. A purged list leaves NULL. */
    #[ORM\ManyToOne(targetEntity: ShoppingList::class)]
    #[ORM\JoinColumn(name: 'shopping_list_id', referencedColumnName: 'id', nullable: true, onDelete: 'SET NULL')]
    private ?ShoppingList $shoppingList = null;

    /** Attached checklist run; grants no access to it. A purged run leaves NULL. */
    #[ORM\ManyToOne(targetEntity: ChecklistRun::class)]
    #[ORM\JoinColumn(name: 'checklist_run_id', referencedColumnName: 'id', nullable: true, onDelete: 'SET NULL')]
    private ?ChecklistRun $checklistRun = null;

    public function getShoppingListId(): ?int
    {
        return $this->shoppingList?->getId();
    }

    public function setShoppingList(?ShoppingList $shoppingList): static
    {
        $this->shoppingList = $shoppingList;
        return $this;
    }

    public function getChecklistRunId(): ?string
    {
        return $this->checklistRun?->getId();
    }

    public function setChecklistRun(?ChecklistRun $checklistRun): static
    {
        $this->checklistRun = $checklistRun;
        return $this;
    }

    public function getId(): ?int
    {
        return $this->id;
    }

    public function getText(): ?string
    {
        return $this->text;
    }

    public function setText(string $text): static
    {
        $this->text = $text;
        return $this;
    }

    public function isDone(): bool
    {
        return $this->done;
    }

    public function setDone(bool $done): static
    {
        $this->done = $done;
        return $this;
    }

    public function getDueDate(): ?\DateTimeImmutable
    {
        return $this->dueDate;
    }

    public function setDueDate(?\DateTimeImmutable $dueDate): static
    {
        $this->dueDate = $dueDate;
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
