<?php

declare(strict_types=1);

namespace App\Service;

use App\Ai\AiProvider;
use App\Ai\Crypto\AiKeyCipher;
use App\Ai\Crypto\AiKeysUnavailableException;
use App\Dto\Input\AiIntegrationInput;
use App\Entity\AiIntegration;
use App\Entity\AiIntegrationAudit;
use App\Repository\AiIntegrationAuditRepository;
use App\Repository\AiIntegrationRepository;
use Doctrine\DBAL\Exception\UniqueConstraintViolationException;
use Doctrine\ORM\EntityManagerInterface;
use MyDashboard\Shared\RequestId\RequestIdStorage;
use MyDashboard\Shared\Validation\Violation;
use Psr\Log\LoggerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\HttpKernel\Exception\ConflictHttpException;
use Symfony\Component\Validator\Exception\ValidationFailedException;

/**
 * Settings: AI vendor API keys per instance (W9). The key is write-only: it is encrypted (AiKeyCipher) and never read
 * back by any endpoint. Every query names the instance explicitly (SR-3); every change writes an audit row in the SAME
 * transaction (SR-11) and a record to the `audit` log channel (provider, action, actor, instance: never the key).
 */
final class AiIntegrationService
{
    public function __construct(
        private readonly EntityManagerInterface $em,
        private readonly AiIntegrationRepository $integrations,
        private readonly AiIntegrationAuditRepository $audit,
        private readonly AiKeyCipher $cipher,
        private readonly RequestIdStorage $requestIds,
        #[Autowire(service: 'monolog.logger.audit')]
        private readonly LoggerInterface $auditLogger,
    ) {
    }

    /**
     * Status of all vendors (configured or not): a fixed shape, no key material.
     *
     * @return array{items: list<array<string, mixed>>, encryptionAvailable: bool}
     */
    public function status(string $instanceId): array
    {
        $byProvider = [];
        foreach ($this->integrations->findAllForInstance($instanceId) as $integration) {
            $byProvider[$integration->getProvider()->value] = $integration;
        }

        $items = [];
        foreach (AiProvider::cases() as $provider) {
            $items[] = $this->view($provider, $byProvider[$provider->value] ?? null);
        }

        return ['items' => $items, 'encryptionAvailable' => $this->cipher->isAvailable()];
    }

    /**
     * Creates or updates the integration of one vendor.
     *
     * @return array<string, mixed>
     *
     * @throws AiKeysUnavailableException  the encryption key is missing: nothing is written (503)
     * @throws ValidationFailedException
     */
    public function save(string $instanceId, AiProvider $provider, #[\SensitiveParameter] AiIntegrationInput $input, ?string $actorId, ?string $ip): array
    {
        // Before anything is read or written: without the key the feature is off (SR-4).
        $this->cipher->assertAvailable();

        $newKey = $input->provided('apiKey') && $input->apiKey !== null && $input->apiKey !== '' ? $input->apiKey : null;
        if ($newKey !== null) {
            $this->assertKeyShape($provider, $newKey);
        }

        $existing = $this->integrations->findOneForInstance($instanceId, $provider);
        if ($existing === null && $newKey === null) {
            throw Violation::exception('apiKey', 'The API key is required to configure this integration.');
        }
        $model = $input->provided('model') ? ($input->model === '' ? null : $input->model) : false;
        $enabled = $input->provided('enabled') ? $input->enabled : null;

        /** @var list<string> $actions */
        $actions = [];
        try {
            $integration = $this->em->wrapInTransaction(
                function () use ($existing, $instanceId, $provider, $actorId, $ip, $newKey, $model, $enabled, &$actions): AiIntegration {
                    return $this->apply($existing, $instanceId, $provider, $actorId, $ip, $newKey, $model, $enabled, $actions);
                },
            );
        } catch (UniqueConstraintViolationException) {
            // Two concurrent first saves of the same vendor: the loser is told to retry (it then updates).
            throw new ConflictHttpException('The integration was changed concurrently. Reload and try again.');
        }
        foreach ($actions as $action) {
            $this->logChange($instanceId, $actorId, $action, $provider);
        }

        return $this->view($provider, $integration);
    }

    /** Physical delete (SR-21). Idempotent: nothing to delete is not an error. Works without the encryption key. */
    public function delete(string $instanceId, AiProvider $provider, ?string $actorId, ?string $ip): void
    {
        $existing = $this->integrations->findOneForInstance($instanceId, $provider);
        if ($existing === null) {
            return;
        }

        $this->em->wrapInTransaction(function () use ($existing, $instanceId, $provider, $actorId, $ip): void {
            $this->em->remove($existing);
            $this->em->persist(new AiIntegrationAudit($instanceId, $actorId, AiIntegrationAudit::ACTION_DELETED, $provider, $this->requestIds->get(), $ip));
        });
        $this->logChange($instanceId, $actorId, AiIntegrationAudit::ACTION_DELETED, $provider);
    }

    /**
     * Removes every integration of an instance that is being decommissioned (SR-21), one audit row each.
     *
     * @return int number of deleted integrations
     */
    public function deleteAllForInstance(string $instanceId, ?string $actorId): int
    {
        $count = 0;
        foreach ($this->integrations->findAllForInstance($instanceId) as $integration) {
            $this->delete($instanceId, $integration->getProvider(), $actorId, null);
            ++$count;
        }

        return $count;
    }

    /**
     * Audit trail of one instance, newest first.
     *
     * @return array{items: list<array<string, mixed>>, total: int}
     */
    public function auditPage(string $instanceId, int $limit, int $offset): array
    {
        $items = array_map(static fn (AiIntegrationAudit $row): array => [
            'id' => $row->getId(),
            'occurredAt' => $row->getOccurredAt()->format(\DATE_ATOM),
            'actorUserId' => $row->getActorUserId(),
            'action' => $row->getAction(),
            'provider' => $row->getProvider()->value,
            'requestId' => $row->getRequestId(),
        ], $this->audit->findForInstance($instanceId, $limit, $offset));

        return ['items' => $items, 'total' => $this->audit->countForInstance($instanceId)];
    }

    /**
     * Changes the entity and records the audit rows; runs inside the transaction (the flush is done by it).
     *
     * @param list<string>                          $actions filled with the audit actions
     * @param string|null|false                      $model   false = field not sent
     */
    private function apply(
        ?AiIntegration $integration,
        string $instanceId,
        AiProvider $provider,
        ?string $actorId,
        ?string $ip,
        #[\SensitiveParameter] ?string $newKey,
        string|false|null $model,
        ?bool $enabled,
        array &$actions,
    ): AiIntegration {
        if ($integration === null) {
            $integration = new AiIntegration(
                $instanceId,
                $provider,
                $this->cipher->encrypt((string) $newKey, $instanceId, $provider),
                substr((string) $newKey, -4),
                $actorId,
            );
            if ($model !== false) {
                $integration->changeModel($model, $actorId);
            }
            if ($enabled === false) {
                $integration->changeEnabled(false, $actorId);
            }
            $this->em->persist($integration);
            $actions[] = AiIntegrationAudit::ACTION_CREATED;
        } else {
            if ($newKey !== null) {
                $integration->replaceKey($this->cipher->encrypt($newKey, $instanceId, $provider), substr($newKey, -4), $actorId);
                $actions[] = AiIntegrationAudit::ACTION_KEY_REPLACED;
            }
            if ($model !== false && $model !== $integration->getModel()) {
                $integration->changeModel($model, $actorId);
                $actions[] = AiIntegrationAudit::ACTION_MODEL_CHANGED;
            }
            if ($enabled !== null && $enabled !== $integration->isEnabled()) {
                $integration->changeEnabled($enabled, $actorId);
                $actions[] = $enabled ? AiIntegrationAudit::ACTION_ENABLED : AiIntegrationAudit::ACTION_DISABLED;
            }
        }
        foreach ($actions as $action) {
            $this->em->persist(new AiIntegrationAudit($instanceId, $actorId, $action, $provider, $this->requestIds->get(), $ip));
        }

        return $integration;
    }

    /** @return array<string, mixed> */
    private function view(AiProvider $provider, ?AiIntegration $integration): array
    {
        return [
            'provider' => $provider->value,
            'label' => $provider->label(),
            'configured' => $integration !== null,
            'enabled' => $integration?->isEnabled() ?? false,
            'keyLast4' => $integration?->getKeyLast4(),
            'model' => $integration?->getModel(),
            'updatedAt' => $integration?->getUpdatedAt()->format(\DATE_ATOM),
        ];
    }

    /** @throws ValidationFailedException */
    private function assertKeyShape(AiProvider $provider, #[\SensitiveParameter] string $key): void
    {
        $length = strlen($key);
        if (
            $length < $provider->minKeyLength() || $length > $provider->maxKeyLength()
            || preg_match($provider->keyCharacterPattern(), $key) !== 1
        ) {
            // No invalidValue: the rejected key must not travel into the exception, the response or the logs.
            throw Violation::exception('apiKey', 'The API key has an invalid format for this provider.');
        }
    }

    private function logChange(string $instanceId, ?string $actorId, string $action, AiProvider $provider): void
    {
        $this->auditLogger->info('ai_integration.changed', [
            'action' => $action,
            'provider' => $provider->value,
            'actor_user_id' => $actorId,
            'instance_id' => $instanceId,
        ]);
    }
}
