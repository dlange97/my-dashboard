<?php

declare(strict_types=1);

namespace App\Tests\Functional;

use App\Entity\Instance;
use App\Entity\RoleDefinition;
use Symfony\Component\HttpFoundation\Response;

/**
 * Helpers for security tests: users of one instance with chosen roles, calls with their JWT.
 */
abstract class AuthApiTestCase extends AuthWebTestCase
{
    protected Instance $instance;

    protected function setUp(): void
    {
        parent::setUp();
        // Custom roles of earlier tests (system roles come from migrations and stay).
        $this->em()->getConnection()->executeStatement('DELETE FROM role_definition WHERE is_system = 0');
        $this->instance = $this->createInstance('alpha');
    }

    /**
     * @param list<string> $roles stored roles (e.g. ['ROLE_ADMIN', 'ROLE_PLATFORM'])
     */
    protected function member(string $email, array $roles, ?Instance $instance = null): string
    {
        $instance ??= $this->instance;
        // The kernel is rebooted between requests: re-attach the instance to the current entity manager.
        $instance = $this->em()->find(Instance::class, $instance->getId()) ?? $instance;
        $user = $this->createUser($email, [$instance], $roles[0], (string) $instance->getId());
        $user->setRoles($roles);
        $this->em()->flush();

        return (string) $user->getId();
    }

    protected function customRole(string $slug, array $permissions): void
    {
        $role = (new RoleDefinition())->setName($slug)->setSlug($slug)->setPermissions($permissions)->setIsSystem(false);
        $this->em()->persist($role);
        $this->em()->flush();
    }

    protected function tokenFor(string $email): string
    {
        return (string) $this->json($this->login($email, mobile: true))['token'];
    }

    /** @param array<string, mixed>|null $body */
    protected function call(string $token, string $method, string $uri, ?array $body = null, ?Instance $instance = null): Response
    {
        $this->client->request($method, $uri, server: [
            'HTTP_AUTHORIZATION' => 'Bearer ' . $token,
            'HTTP_X_INSTANCE_ID' => (string) ($instance ?? $this->instance)->getId(),
            'CONTENT_TYPE'       => 'application/json',
            'HTTP_ACCEPT'        => 'application/json',
        ], content: $body === null ? null : json_encode($body, JSON_THROW_ON_ERROR));

        return $this->client->getResponse();
    }

    protected function instanceId(): string
    {
        return (string) $this->instance->getId();
    }
}
