<?php

declare(strict_types=1);

namespace App\Entity;

use App\Repository\AccessRequestRepository;
use Doctrine\DBAL\Types\Types;
use Doctrine\ORM\Mapping as ORM;

/**
 * A request for access to one instance (contract K9), sent from the public form.
 *
 * Minimal storage so administrators of the instance can see how many requests wait
 * (GET /auth/access-requests/count) and so repeated requests can be de-duplicated. Personal data:
 * purged after 90 days by `app:purge-access-requests` (auth-scheduler).
 */
#[ORM\Entity(repositoryClass: AccessRequestRepository::class)]
#[ORM\Table(name: 'access_request')]
#[ORM\Index(name: 'idx_access_request_instance_status', columns: ['instance_id', 'status', 'created_at'])]
#[ORM\Index(name: 'idx_access_request_instance_email', columns: ['instance_id', 'email'])]
#[ORM\Index(name: 'idx_access_request_created_at', columns: ['created_at'])]
class AccessRequest
{
    public const STATUS_PENDING = 'pending';

    #[ORM\Id]
    #[ORM\Column(type: Types::STRING, length: 36)]
    private string $id;

    #[ORM\Column(type: Types::STRING, length: 36)]
    private string $instanceId;

    #[ORM\Column(type: Types::STRING, length: 180)]
    private string $email;

    #[ORM\Column(type: Types::STRING, length: 100, nullable: true)]
    private ?string $firstName;

    #[ORM\Column(type: Types::STRING, length: 100, nullable: true)]
    private ?string $lastName;

    #[ORM\Column(type: Types::TEXT, nullable: true)]
    private ?string $message;

    #[ORM\Column(type: Types::STRING, length: 20, options: ['default' => self::STATUS_PENDING])]
    private string $status = self::STATUS_PENDING;

    /** Correlation ID (X-Request-Id) of the HTTP request that created it. */
    #[ORM\Column(type: Types::STRING, length: 128, nullable: true)]
    private ?string $requestId;

    #[ORM\Column(type: Types::DATETIME_IMMUTABLE)]
    private \DateTimeImmutable $createdAt;

    public function __construct(
        string $id,
        string $instanceId,
        string $email,
        ?string $firstName,
        ?string $lastName,
        ?string $message,
        ?string $requestId,
        \DateTimeImmutable $createdAt,
    ) {
        $this->id = $id;
        $this->instanceId = $instanceId;
        $this->email = $email;
        $this->firstName = $firstName;
        $this->lastName = $lastName;
        $this->message = $message;
        $this->requestId = $requestId;
        $this->createdAt = $createdAt;
    }

    public function getId(): string
    {
        return $this->id;
    }

    public function getInstanceId(): string
    {
        return $this->instanceId;
    }

    public function getEmail(): string
    {
        return $this->email;
    }

    public function getFirstName(): ?string
    {
        return $this->firstName;
    }

    public function getLastName(): ?string
    {
        return $this->lastName;
    }

    public function getMessage(): ?string
    {
        return $this->message;
    }

    public function getStatus(): string
    {
        return $this->status;
    }

    public function getRequestId(): ?string
    {
        return $this->requestId;
    }

    public function getCreatedAt(): \DateTimeImmutable
    {
        return $this->createdAt;
    }
}
