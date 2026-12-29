<?php

declare(strict_types=1);

namespace App\Entity;

use App\Ai\AiProvider;
use App\Repository\AiIntegrationAuditRepository;
use Doctrine\ORM\Mapping as ORM;
use Symfony\Component\Uid\Uuid;

/**
 * Append-only audit trail of changes to AI integrations (SR-11). Never carries a key value or an e-mail:
 * only who (user id), where (instance), what (action, provider) and when. The application has no way to update
 * or delete a row; only the retention command (app:ai-audit:purge, 12 months) removes old ones.
 */
#[ORM\Entity(repositoryClass: AiIntegrationAuditRepository::class)]
#[ORM\Table(name: 'ai_integration_audit')]
#[ORM\Index(name: 'idx_ai_audit_instance_time', columns: ['instance_id', 'occurred_at'])]
#[ORM\Index(name: 'idx_ai_audit_time', columns: ['occurred_at'])]
class AiIntegrationAudit
{
    public const ACTION_CREATED = 'created';
    public const ACTION_KEY_REPLACED = 'key_replaced';
    public const ACTION_ENABLED = 'enabled';
    public const ACTION_DISABLED = 'disabled';
    public const ACTION_MODEL_CHANGED = 'model_changed';
    public const ACTION_DELETED = 'deleted';

    #[ORM\Id]
    #[ORM\Column(type: 'string', length: 36)]
    private string $id;

    #[ORM\Column(type: 'datetime_immutable')]
    private \DateTimeImmutable $occurredAt;

    #[ORM\Column(type: 'string', length: 36, nullable: false)]
    private string $instanceId;

    #[ORM\Column(type: 'string', length: 64, nullable: true)]
    private ?string $actorUserId;

    #[ORM\Column(type: 'string', length: 24)]
    private string $action;

    #[ORM\Column(type: 'string', length: 16, enumType: AiProvider::class)]
    private AiProvider $provider;

    #[ORM\Column(type: 'string', length: 128, nullable: true)]
    private ?string $requestId;

    #[ORM\Column(type: 'string', length: 45, nullable: true)]
    private ?string $ip;

    public function __construct(string $instanceId, ?string $actorUserId, string $action, AiProvider $provider, ?string $requestId, ?string $ip)
    {
        $this->id = Uuid::v7()->toRfc4122();
        $this->occurredAt = new \DateTimeImmutable();
        $this->instanceId = $instanceId;
        $this->actorUserId = $actorUserId;
        $this->action = $action;
        $this->provider = $provider;
        $this->requestId = $requestId;
        $this->ip = $ip;
    }

    public function getId(): string
    {
        return $this->id;
    }

    public function getOccurredAt(): \DateTimeImmutable
    {
        return $this->occurredAt;
    }

    public function getInstanceId(): string
    {
        return $this->instanceId;
    }

    public function getActorUserId(): ?string
    {
        return $this->actorUserId;
    }

    public function getAction(): string
    {
        return $this->action;
    }

    public function getProvider(): AiProvider
    {
        return $this->provider;
    }

    public function getIp(): ?string
    {
        return $this->ip;
    }

    public function getRequestId(): ?string
    {
        return $this->requestId;
    }
}
