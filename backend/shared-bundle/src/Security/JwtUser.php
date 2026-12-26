<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Security;

use Lexik\Bundle\JWTAuthenticationBundle\Security\User\JWTUserInterface;

final class JwtUser implements JWTUserInterface, InstanceMemberInterface
{
    /**
     * @param list<string>      $roles
     * @param list<string>      $permissions
     * @param list<string>|null $instances   null = token without membership information
     */
    public function __construct(
        private readonly string $userId,
        private readonly string $email,
        private readonly ?string $firstName,
        private readonly ?string $lastName,
        private readonly array $roles,
        private readonly array $permissions,
        private readonly ?array $instances = null,
        private readonly ?string $instanceId = null,
    ) {
    }

    /** @param array<string, mixed> $payload */
    public static function createFromPayload($username, array $payload): self
    {
        $instanceId = isset($payload['instanceId']) && is_string($payload['instanceId']) && $payload['instanceId'] !== ''
            ? $payload['instanceId']
            : null;

        return new self(
            userId: (string) ($payload['id'] ?? ''),
            email: $username,
            firstName: $payload['firstName'] ?? null,
            lastName: $payload['lastName'] ?? null,
            roles: $payload['roles'] ?? ['ROLE_USER'],
            permissions: $payload['permissions'] ?? [],
            instances: self::resolveInstances($payload, $instanceId),
            instanceId: $instanceId,
        );
    }

    public function getUserIdentifier(): string
    {
        return $this->email;
    }

    /** @return list<string> */
    public function getRoles(): array
    {
        $roles   = $this->roles;
        $roles[] = 'ROLE_USER';
        return array_values(array_unique($roles));
    }

    public function eraseCredentials(): void
    {
    }

    public function getUserId(): string
    {
        return $this->userId;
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

    /** @return list<string> */
    public function getPermissions(): array
    {
        return $this->permissions;
    }

    public function getInstanceIds(): ?array
    {
        return $this->instances;
    }

    public function getInstanceId(): ?string
    {
        return $this->instanceId;
    }

    /**
     * `instances` claim (K4). Tokens issued before the claim existed fall back to the
     * single `instanceId` claim; without either, membership is unknown (null).
     *
     * @param array<string, mixed> $payload
     * @return list<string>|null
     */
    private static function resolveInstances(array $payload, ?string $instanceId): ?array
    {
        $claim = $payload['instances'] ?? null;
        if (is_array($claim)) {
            return array_values(array_filter(
                array_map(static fn (mixed $id): string => is_scalar($id) ? (string) $id : '', $claim),
                static fn (string $id): bool => $id !== '',
            ));
        }

        return $instanceId !== null ? [$instanceId] : null;
    }
}
