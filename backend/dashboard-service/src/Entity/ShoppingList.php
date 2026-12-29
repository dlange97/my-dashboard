<?php

declare(strict_types=1);

namespace App\Entity;

use App\Repository\ShoppingListRepository;
use App\Traits\HasInstanceId;
use App\Traits\TimestampableTrait;
use Doctrine\Common\Collections\ArrayCollection;
use Doctrine\Common\Collections\Collection;
use App\Shopping\ShoppingCategory;
use Doctrine\ORM\Mapping as ORM;
use MyDashboard\Shared\Live\LiveVersionTrait;
use MyDashboard\Shared\Live\LiveVersionedInterface;
use MyDashboard\Shared\SoftDelete\SoftDeletableInterface;
use MyDashboard\Shared\SoftDelete\SoftDeletableTrait;
use Symfony\Component\Validator\Constraints as Assert;

#[ORM\Entity(repositoryClass: ShoppingListRepository::class)]
#[ORM\Table(name: 'shopping_list')]
#[ORM\Index(name: 'IDX_SHOPPING_LIST_OWNER', columns: ['owner_id'])]
#[ORM\Index(name: 'idx_shopping_list_instance', columns: ['instance_id'])]
#[ORM\Index(name: 'idx_shopping_list_deleted_at', columns: ['deleted_at'])]
#[ORM\HasLifecycleCallbacks]
class ShoppingList implements ShareableResourceInterface, SoftDeletableInterface, LiveVersionedInterface
{
    use SoftDeletableTrait;
    use HasInstanceId;
    use TimestampableTrait;
    use LiveVersionTrait;

    public const STATUS_ACTIVE = 'active';
    public const STATUS_ARCHIVED = 'archived';

    #[ORM\Id]
    #[ORM\Column(type: 'integer')]
    #[ORM\GeneratedValue(strategy: 'AUTO')]
    private ?int $id = null;

    #[ORM\Column(length: 255)]
    #[Assert\NotBlank]
    private ?string $name = null;

    #[ORM\Column(length: 20, options: ['default' => self::STATUS_ACTIVE])]
    #[Assert\Choice(choices: [self::STATUS_ACTIVE, self::STATUS_ARCHIVED])]
    private string $status = self::STATUS_ACTIVE;

    #[ORM\Column(type: 'date_immutable', nullable: true)]
    private ?\DateTimeImmutable $dueDate = null;

    /** Owner UUID from auth-service (no FK – cross-service boundary). */
    #[ORM\Column(type: 'string', length: 36, nullable: true)]
    private ?string $ownerId = null;

    /** @var array<mixed> JSON column: old rows are filtered in getSharedWithUserIds() */
    #[ORM\Column(type: 'json')]
    private array $sharedWithUserIds = [];

    /**
     * Order of the category groups (keys of ShoppingCategory); NULL = default order.
     *
     * @var list<string>|null
     */
    #[ORM\Column(name: 'category_order', type: 'json', nullable: true)]
    private mixed $categoryOrder = null;

    /** @var Collection<int, ShoppingListProduct> */
    #[ORM\OneToMany(targetEntity: ShoppingListProduct::class, mappedBy: 'shoppingList', cascade: ['persist', 'remove'], orphanRemoval: true)]
    #[ORM\OrderBy(['position' => 'ASC'])]
    private Collection $products;

    public function __construct()
    {
        $this->products = new ArrayCollection();
    }

    public function getId(): ?int
    {
        return $this->id;
    }

    public function getName(): ?string
    {
        return $this->name;
    }

    public function setName(string $name): static
    {
        $this->name = $name;
        return $this;
    }

    public function getStatus(): string
    {
        return $this->status;
    }

    public function setStatus(string $status): static
    {
        $this->status = $status;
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

    /**
     * Defensive read (SR-9): a damaged value in the database yields the default order (null), never an exception.
     *
     * @return list<string>|null
     */
    public function getCategoryOrder(): ?array
    {
        if (!is_array($this->categoryOrder)) {
            return null;
        }

        $order = [];
        foreach ($this->categoryOrder as $key) {
            $valid = ShoppingCategory::canonicalKey($key);
            if ($valid !== null && !in_array($valid, $order, true)) {
                $order[] = $valid;
            }
        }

        return $order === [] ? null : $order;
    }

    /**
     * Stores a validated order; anything that is not a known category key is dropped, an empty
     * order resets to the default (NULL).
     *
     * @param list<string>|null $order
     */
    public function setCategoryOrder(?array $order): static
    {
        $this->categoryOrder = null;
        if ($order === null) {
            return $this;
        }

        $this->categoryOrder = $order;
        $this->categoryOrder = $this->getCategoryOrder();

        return $this;
    }

    /** @return Collection<int, ShoppingListProduct> */
    public function getProducts(): Collection
    {
        return $this->products;
    }

    public function addProduct(ShoppingListProduct $product): static
    {
        if (!$this->products->contains($product)) {
            $this->products->add($product);
            $product->setShoppingList($this);
        }
        return $this;
    }

    public function removeProduct(ShoppingListProduct $product): static
    {
        if ($this->products->removeElement($product)) {
            if ($product->getShoppingList() === $this) {
                $product->setShoppingList(null);
            }
        }
        return $this;
    }
}
