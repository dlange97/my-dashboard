<?php

declare(strict_types=1);

namespace App\Tests\Functional;

use App\Entity\Instance;
use App\Entity\User;
use MyDashboard\Shared\Message\UserInvited;
use MyDashboard\Shared\Testing\OpenApiContractAssertions;
use Nelmio\ApiDocBundle\ApiDocGenerator;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\Messenger\Transport\InMemory\InMemoryTransport;
use Symfony\Component\Routing\RouterInterface;

/**
 * W4: problem+json (K2), request DTOs (422), backlog F2 (invite resend, user filters, hidden tiles)
 * and the OpenAPI contract of auth.
 */
final class ApiContractTest extends AuthWebTestCase
{
    use OpenApiContractAssertions;

    private Instance $instance;
    private string $token;

    protected function setUp(): void
    {
        parent::setUp();
        $this->instance = $this->createInstance('alpha');
        $this->createUser('admin@alpha.test', [$this->instance], 'ROLE_ADMIN', $this->instanceId());
        // SEC-02: platform operator (writes of global resources).
        $this->createUser('platform@alpha.test', [$this->instance], 'ROLE_ADMIN', $this->instanceId())
            ->setRoles(['ROLE_ADMIN', 'ROLE_PLATFORM']);
        $this->em()->flush();
        $this->token = (string) $this->json($this->login('admin@alpha.test', mobile: true))['token'];
    }

    public function testMissingRequiredFieldIs422AndMalformedJsonIs400(): void
    {
        $missing = $this->api('POST', '/auth/users', ['firstName' => 'No email']);
        self::assertSame(422, $missing->getStatusCode(), (string) $missing->getContent());
        self::assertSame('application/problem+json', $missing->headers->get('Content-Type'));
        $body = $this->json($missing);
        self::assertSame('email', $body['violations'][0]['propertyPath']);
        self::assertSame($body['detail'], $body['error']);
        self::assertArrayHasKey('requestId', $body);

        $wrongType = $this->api('PATCH', '/auth/me', ['firstName' => ['x']]);
        self::assertSame(422, $wrongType->getStatusCode());

        $this->client->request('POST', '/auth/roles', server: $this->headers(), content: '{bad');
        self::assertSame(400, $this->client->getResponse()->getStatusCode());

        $role = $this->api('PATCH', '/auth/users/' . $this->userId('admin@alpha.test') . '/role', []);
        self::assertSame(422, $role->getStatusCode());
        self::assertSame('role', $this->json($role)['violations'][0]['propertyPath']);

        $domain = $this->api('POST', '/auth/users', ['email' => 'x@alpha.test', 'password' => 'short']);
        self::assertSame(422, $domain->getStatusCode());
        self::assertSame('password', $this->json($domain)['violations'][0]['propertyPath']);
    }

    public function testErrorsAreProblemJson(): void
    {
        $this->client->request('GET', '/auth/me');
        $unauthorized = $this->client->getResponse();
        self::assertSame(401, $unauthorized->getStatusCode());
        self::assertSame('application/problem+json', $unauthorized->headers->get('Content-Type'));

        $notFound = $this->api('GET', '/auth/users/00000000-0000-0000-0000-000000000000');
        self::assertSame(404, $notFound->getStatusCode());
        self::assertSame('User not found.', $this->json($notFound)['detail']);

        $this->client->request('POST', '/auth/invite/unknown-token', server: ['CONTENT_TYPE' => 'application/json'], content: '{"password":"Secret123!"}');
        self::assertSame(404, $this->client->getResponse()->getStatusCode());
        self::assertSame('application/problem+json', $this->client->getResponse()->headers->get('Content-Type'));

        $this->client->request('GET', '/auth/instances/resolve?subdomain=ghost');
        self::assertSame(404, $this->client->getResponse()->getStatusCode());
        self::assertSame('application/problem+json', $this->client->getResponse()->headers->get('Content-Type'));

        $self = $this->api('DELETE', '/auth/users/' . $this->userId('admin@alpha.test'));
        self::assertSame(409, $self->getStatusCode());
    }

    public function testInviteCanBeResentOnlyForInvitedUsersAndIsLimited(): void
    {
        $this->client->disableReboot();
        $created = $this->api('POST', '/auth/users', ['email' => 'invitee@alpha.test', 'inviteUser' => true]);
        self::assertSame(201, $created->getStatusCode(), (string) $created->getContent());
        $userId = (string) $this->json($created)['user']['id'];
        $firstReference = $this->json($created)['inviteReference'];

        $resent = $this->api('POST', '/auth/users/' . $userId . '/invite/resend');
        self::assertSame(202, $resent->getStatusCode(), (string) $resent->getContent());
        $body = $this->json($resent);
        self::assertTrue($body['inviteNotificationSent']);
        self::assertNotSame($firstReference, $body['inviteReference']);

        $sent = $this->transport()->getSent();
        self::assertCount(1, $sent);
        $event = $sent[0]->getMessage();
        self::assertInstanceOf(UserInvited::class, $event);
        self::assertSame('invitee@alpha.test', $event->recipientEmail);
        self::assertSame($this->instanceId(), $event->instanceId);

        $statuses = $this->em()->getConnection()->fetchFirstColumn('SELECT status FROM user_invite WHERE user_id = ? ORDER BY id', [$userId]);
        self::assertSame(['revoked', 'pending'], $statuses);

        self::assertSame(202, $this->api('POST', '/auth/users/' . $userId . '/invite/resend')->getStatusCode());
        self::assertSame(202, $this->api('POST', '/auth/users/' . $userId . '/invite/resend')->getStatusCode());
        $limited = $this->api('POST', '/auth/users/' . $userId . '/invite/resend');
        self::assertSame(429, $limited->getStatusCode());
        self::assertNotNull($limited->headers->get('Retry-After'));

        $active = $this->api('POST', '/auth/users/' . $this->userId('admin@alpha.test') . '/invite/resend');
        self::assertSame(409, $active->getStatusCode());
        self::assertSame(404, $this->api('POST', '/auth/users/00000000-0000-0000-0000-000000000000/invite/resend')->getStatusCode());
    }

    public function testUserListFiltersByRoleAndStatus(): void
    {
        $this->createUser('user@alpha.test', [$this->instance], 'ROLE_USER', $this->instanceId());
        $this->createUser('invited@alpha.test', [$this->instance], 'ROLE_USER', $this->instanceId(), User::STATUS_INVITED);

        $admins = $this->json($this->api('GET', '/auth/users?role=ROLE_ADMIN'));
        self::assertEqualsCanonicalizing(['admin@alpha.test', 'platform@alpha.test'], array_column($admins['items'], 'email'));
        self::assertSame(2, $admins['pagination']['total']);

        $invited = $this->json($this->api('GET', '/auth/users?role=ROLE_USER&status=invited'));
        self::assertSame(['invited@alpha.test'], array_column($invited['items'], 'email'));

        self::assertCount(4, $this->json($this->api('GET', '/auth/users'))['items']);

        $badStatus = $this->api('GET', '/auth/users?status=deleted');
        self::assertSame(422, $badStatus->getStatusCode());
        self::assertSame('status', $this->json($badStatus)['violations'][0]['propertyPath']);
        self::assertSame(422, $this->api('GET', '/auth/users?role=ROLE_NOPE')->getStatusCode());
    }

    public function testDashboardLayoutKeepsHiddenTilesWhenNotSent(): void
    {
        $saved = $this->api('PATCH', '/auth/me', ['dashboardLayout' => [
            'order'  => ['notes', 'todos'],
            'scales' => ['notes' => 1.2],
            'hidden' => ['events', ' events ', 'weather'],
        ]]);
        self::assertSame(200, $saved->getStatusCode(), (string) $saved->getContent());
        self::assertSame(['events', 'weather'], $this->json($saved)['user']['dashboardLayout']['hidden']);

        $legacyClient = $this->json($this->api('PATCH', '/auth/me', ['dashboardLayout' => ['order' => ['todos'], 'scales' => []]]));
        self::assertSame(['todos'], $legacyClient['user']['dashboardLayout']['order']);
        self::assertSame(['events', 'weather'], $legacyClient['user']['dashboardLayout']['hidden']);

        $cleared = $this->json($this->api('PATCH', '/auth/me', ['dashboardLayout' => ['order' => [], 'scales' => [], 'hidden' => []]]));
        self::assertSame([], $cleared['user']['dashboardLayout']['hidden']);

        $invalid = $this->api('PATCH', '/auth/me', ['dashboardLayout' => ['hidden' => 'events']]);
        self::assertSame(422, $invalid->getStatusCode());
        self::assertSame('dashboardLayout', $this->json($invalid)['violations'][0]['propertyPath']);
    }

    public function testOpenApiDocumentsEveryRouteAndMatchesSerializers(): void
    {
        /** @var ApiDocGenerator $generator */
        $generator = static::getContainer()->get('nelmio_api_doc.generator.default');
        /** @var array<string, mixed> $spec */
        $spec = json_decode($generator->generate()->toJson(), true, 512, JSON_THROW_ON_ERROR);

        $routes = [];
        foreach (static::getContainer()->get(RouterInterface::class)->getRouteCollection() as $route) {
            $path = $route->getPath();
            if (!str_starts_with($path, '/auth/') || preg_match('#^/auth/docs(\.json)?$#', $path) === 1) {
                continue;
            }
            foreach ($route->getMethods() as $method) {
                $routes[] = $method . ' ' . $path;
            }
        }
        self::assertOpenApiContract($spec, $routes);

        $me = $this->json($this->api('GET', '/auth/me'))['user'];
        self::assertMatchesSchema($spec, 'UserView', $me);
        self::assertMatchesSchema($spec, 'UserListItemView', $this->json($this->api('GET', '/auth/users'))['items'][0]);
        self::assertMatchesSchema($spec, 'RoleView', $this->json($this->api('GET', '/auth/roles'))[0]);
        // SEC-02: session settings are global, so writing them needs the platform operator.
        $this->token = (string) $this->json($this->login('platform@alpha.test', mobile: true))['token'];
        $setting = $this->api('POST', '/auth/settings/jwt-session', ['name' => 'Default', 'ttlDays' => 7]);
        self::assertLessThan(300, $setting->getStatusCode(), (string) $setting->getContent());
        self::assertMatchesSchema($spec, 'JwtSessionSettingView', $this->json($setting));
        $this->client->request('GET', '/auth/instances/resolve?subdomain=alpha');
        self::assertMatchesSchema($spec, 'InstanceView', $this->json($this->client->getResponse()));
    }

    /** @param array<string, mixed>|null $body */
    private function api(string $method, string $uri, ?array $body = null): Response
    {
        $this->client->request($method, $uri, server: $this->headers(), content: $body === null ? null : json_encode($body, JSON_THROW_ON_ERROR));

        return $this->client->getResponse();
    }

    /** @return array<string, string> */
    private function headers(): array
    {
        return [
            'HTTP_AUTHORIZATION' => 'Bearer ' . $this->token,
            'HTTP_X_INSTANCE_ID' => $this->instanceId(),
            'CONTENT_TYPE'       => 'application/json',
            'HTTP_ACCEPT'        => 'application/json',
        ];
    }

    private function instanceId(): string
    {
        return (string) $this->instance->getId();
    }

    private function userId(string $email): string
    {
        return (string) $this->em()->getConnection()->fetchOne('SELECT id FROM `user` WHERE email = ?', [$email]);
    }

    private function transport(): InMemoryTransport
    {
        /** @var InMemoryTransport $transport */
        $transport = static::getContainer()->get('messenger.transport.async');

        return $transport;
    }
}
