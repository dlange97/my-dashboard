<?php

declare(strict_types=1);

namespace App\Tests\Functional;

use MyDashboard\Shared\Message\UserInvited;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\Messenger\Transport\InMemory\InMemoryTransport;

/**
 * P1 from W2: user management in auth must not leak users across instances (K4),
 * and invitations / access requests are published as K5 events with the instance.
 */
final class UserInstanceIsolationTest extends AuthWebTestCase
{
    private function adminToken(string $email): string
    {
        return (string) $this->json($this->login($email, mobile: true))['token'];
    }

    private function call(string $method, string $uri, string $token, string $instanceId, ?array $body = null): Response
    {
        $this->client->request($method, $uri, server: [
            'HTTP_AUTHORIZATION' => 'Bearer ' . $token,
            'HTTP_X_INSTANCE_ID' => $instanceId,
            'CONTENT_TYPE' => 'application/json',
        ], content: $body === null ? null : json_encode($body, JSON_THROW_ON_ERROR));

        return $this->client->getResponse();
    }

    private function transport(): InMemoryTransport
    {
        /** @var InMemoryTransport $transport */
        $transport = static::getContainer()->get('messenger.transport.async');

        return $transport;
    }

    public function testListsAndLookupsAreLimitedToTheRequestedInstance(): void
    {
        $alpha = $this->createInstance('alpha');
        $beta  = $this->createInstance('beta');
        $alphaId = (string) $alpha->getId();
        $betaId  = (string) $beta->getId();

        $this->createUser('admin@alpha.test', [$alpha], 'ROLE_ADMIN', $alphaId);
        $this->createUser('member@alpha.test', [], 'ROLE_USER', $alphaId);
        $both = $this->createUser('both@x.test', [$alpha, $beta], 'ROLE_USER', $betaId);
        $foreign = $this->createUser('admin@beta.test', [$beta], 'ROLE_ADMIN', $betaId);

        $token = $this->adminToken('admin@alpha.test');

        $list = $this->json($this->call('GET', '/auth/users?perPage=50', $token, $alphaId));
        $emails = array_column($list['items'], 'email');
        sort($emails);
        self::assertSame(['admin@alpha.test', 'both@x.test', 'member@alpha.test'], $emails);
        self::assertSame(3, $list['pagination']['total']);

        $options = $this->json($this->call('GET', '/auth/users/options?search=beta', $token, $alphaId));
        self::assertSame([], $options['items'], 'options must not offer users of another instance');

        $foreignId = (string) $foreign->getId();
        self::assertSame(404, $this->call('GET', '/auth/users/' . $foreignId, $token, $alphaId)->getStatusCode());
        self::assertSame(404, $this->call('PATCH', '/auth/users/' . $foreignId, $token, $alphaId, ['firstName' => 'X'])->getStatusCode());
        self::assertSame(404, $this->call('PATCH', '/auth/users/' . $foreignId . '/role', $token, $alphaId, ['role' => 'ROLE_USER'])->getStatusCode());
        self::assertSame(404, $this->call('DELETE', '/auth/users/' . $foreignId, $token, $alphaId)->getStatusCode());
        self::assertFalse($this->json($this->call('GET', '/auth/users/exists/' . $foreignId, $token, $alphaId))['exists']);

        // Member of both instances (primary = beta, relation = alpha) is visible from alpha.
        self::assertSame(200, $this->call('GET', '/auth/users/' . $both->getId(), $token, $alphaId)->getStatusCode());
        self::assertTrue($this->json($this->call('GET', '/auth/users/exists/' . $both->getId(), $token, $alphaId))['exists']);
    }

    public function testInvitePublishesUserInvitedWithInstance(): void
    {
        $alpha = $this->createInstance('alpha');
        $alphaId = (string) $alpha->getId();
        $this->createUser('admin@alpha.test', [$alpha], 'ROLE_ADMIN', $alphaId);
        $token = $this->adminToken('admin@alpha.test');

        $response = $this->call('POST', '/auth/users', $token, $alphaId, [
            'email' => 'invitee@alpha.test',
            'inviteUser' => true,
        ]);
        self::assertSame(201, $response->getStatusCode(), (string) $response->getContent());
        self::assertTrue($this->json($response)['inviteNotificationSent']);

        $sent = $this->transport()->getSent();
        self::assertCount(1, $sent);
        $event = $sent[0]->getMessage();
        self::assertInstanceOf(UserInvited::class, $event);
        self::assertSame('invitee@alpha.test', $event->recipientEmail);
        self::assertSame($alphaId, $event->instanceId);
        self::assertNotSame('', $event->messageId);
    }
}
