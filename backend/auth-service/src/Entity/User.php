<?php

declare(strict_types=1);

namespace App\Entity;

use App\Repository\UserRepository;
use App\Traits\HasInstanceId;
use App\Traits\TimestampableTrait;
use Doctrine\Common\Collections\ArrayCollection;
use Doctrine\Common\Collections\Collection;
use Doctrine\DBAL\Types\Types;
use Doctrine\ORM\Mapping as ORM;
use MyDashboard\Shared\Doctrine\InstanceScope;
use MyDashboard\Shared\Doctrine\InstanceScoped;
use MyDashboard\Shared\Security\InstanceMemberInterface;
use Symfony\Bridge\Doctrine\Validator\Constraints\UniqueEntity;
use Symfony\Component\Security\Core\User\PasswordAuthenticatedUserInterface;
use Symfony\Component\Security\Core\User\UserInterface;
use Symfony\Component\Validator\Constraints as Assert;

#[ORM\Entity(repositoryClass: UserRepository::class)]
#[ORM\Table(name: '`user`')]
#[ORM\Index(name: 'IDX_8D93D6496BF700BD', columns: ['status'])]
#[InstanceScoped(InstanceScope::Global, reason: 'Membership is the user_instance relation; instance_id is only the primary instance.')]
#[ORM\HasLifecycleCallbacks]
#[UniqueEntity(fields: ['email'], message: 'An account with this email already exists.')]
class User implements UserInterface, PasswordAuthenticatedUserInterface, InstanceMemberInterface
{
    use HasInstanceId;
    use TimestampableTrait;

    public const STATUS_ACTIVE = 'active';
    public const STATUS_INACTIVE = 'inactive';
    public const STATUS_INVITED = 'invited';
    public const STATUS_INVITE_ACCEPTED = 'invite_accepted';

    public const STATUSES = [self::STATUS_ACTIVE, self::STATUS_INACTIVE, self::STATUS_INVITED, self::STATUS_INVITE_ACCEPTED];

    #[ORM\Id]
    #[ORM\Column(type: Types::STRING, length: 36, unique: true)]
    private ?string $id = null;

    #[ORM\Column(length: 180, unique: true)]
    #[Assert\NotBlank]
    #[Assert\Email]
    private ?string $email = null;

    #[ORM\Column(length: 100, nullable: true)]
    private ?string $firstName = null;

    #[ORM\Column(length: 100, nullable: true)]
    private ?string $lastName = null;

    /** @var list<string> */
    #[ORM\Column(type: Types::JSON)]
    private array $roles = [];

    #[ORM\Column(nullable: true)]
    private ?string $password = null;

    #[ORM\Column(length: 20, options: ['default' => self::STATUS_ACTIVE])]
    private string $status = self::STATUS_ACTIVE;

    #[ORM\Column(length: 5, options: ['default' => 'en'])]
    private string $language = 'en';

    /** @var array<string, mixed>|null */
    #[ORM\Column(type: Types::JSON, nullable: true)]
    private ?array $dashboardLayout = null;

    /** @var Collection<int, Instance> */
    #[ORM\ManyToMany(targetEntity: Instance::class)]
    #[ORM\JoinTable(name: 'user_instance')]
    private Collection $instances;

    public function __construct()
    {
        $this->instances = new ArrayCollection();
    }

    public function getId(): ?string
    {
        return $this->id;
    }

    public function setId(string $uuid): static
    {
        $this->id = $uuid;
        return $this;
    }

    public function getEmail(): ?string
    {
        return $this->email;
    }

    public function setEmail(string $email): static
    {
        $this->email = $email;
        return $this;
    }

    public function getFirstName(): ?string
    {
        return $this->firstName;
    }

    public function setFirstName(?string $firstName): static
    {
        $this->firstName = $firstName;
        return $this;
    }

    public function getLastName(): ?string
    {
        return $this->lastName;
    }

    public function setLastName(?string $lastName): static
    {
        $this->lastName = $lastName;
        return $this;
    }

    public function getUserIdentifier(): string
    {
        return (string) $this->email;
    }

    /** @return list<string> */
    public function getRoles(): array
    {
        $roles   = $this->roles;
        $roles[] = 'ROLE_USER';
        return array_unique($roles);
    }

    /**
     *
     * @return list<string>
     */
    public function getStoredRoles(): array
    {
        return $this->roles;
    }

    /** @param list<string> $roles */
    public function setRoles(array $roles): static
    {
        $this->roles = $roles;
        return $this;
    }

    /**
     * Replaces the assignable role and keeps the platform role (SEC-02): assigning a role through the
     * API must neither grant nor take away ROLE_PLATFORM (only the console commands do).
     */
    public function replaceAssignableRole(string $role): static
    {
        $platform = array_values(array_filter(
            $this->roles,
            static fn (string $r): bool => $r === 'ROLE_PLATFORM',
        ));
        $this->roles = [$role, ...$platform];

        return $this;
    }

    public function getPassword(): ?string
    {
        return $this->password;
    }

    public function setPassword(?string $password): static
    {
        $this->password = $password;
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

    public function isActive(): bool
    {
        return $this->status === self::STATUS_ACTIVE;
    }

    public function getLanguage(): string
    {
        return $this->language;
    }

    public function setLanguage(string $language): static
    {
        $this->language = $language;
        return $this;
    }

    /** @return array<string, mixed>|null */
    public function getDashboardLayout(): ?array
    {
        return $this->dashboardLayout;
    }

    /** @param array<string, mixed>|null $dashboardLayout */
    public function setDashboardLayout(?array $dashboardLayout): static
    {
        $this->dashboardLayout = $dashboardLayout;
        return $this;
    }

    public function eraseCredentials(): void
    {
    }

    /** @return Collection<int, Instance> */
    public function getInstances(): Collection
    {
        return $this->instances;
    }

    public function addInstance(Instance $instance): static
    {
        if (!$this->instances->contains($instance)) {
            $this->instances->add($instance);
        }

        return $this;
    }

    public function removeInstance(Instance $instance): static
    {
        $this->instances->removeElement($instance);

        return $this;
    }

    /**
     * Instances the user belongs to: the user_instance relation plus the legacy primary instance.
     *
     * @return list<string>
     */
    public function getInstanceIds(): array
    {
        $ids = [];
        foreach ($this->instances as $instance) {
            $id = $instance->getId();
            if ($id !== null && $id !== '') {
                $ids[] = $id;
            }
        }

        $primary = $this->getInstanceId();
        if ($primary !== null && $primary !== '') {
            $ids[] = $primary;
        }

        return array_values(array_unique($ids));
    }
}
