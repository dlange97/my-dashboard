<?php

declare(strict_types=1);

namespace App\Tests\Functional;

/**
 * Contract K4 in auth-service: X-Instance-Id must belong to the user's instances.
 */
final class InstanceAccessTest extends AuthWebTestCase
{
    public function testForeignInstanceIsForbidden(): void
    {
        $own     = $this->createInstance('own');
        $foreign = $this->createInstance('foreign');
        $this->createUser('admin@example.com', [$own], 'ROLE_ADMIN');
        $token = $this->json($this->login('admin@example.com', mobile: true))['token'];

        $this->client->request('GET', '/auth/users', server: [
            'HTTP_AUTHORIZATION' => 'Bearer ' . $token,
            'HTTP_X_INSTANCE_ID' => (string) $foreign->getId(),
        ]);

        $response = $this->client->getResponse();
        self::assertSame(403, $response->getStatusCode());
        self::assertSame('application/problem+json', $response->headers->get('Content-Type'));
        $body = $this->json($response);
        self::assertSame('You do not have access to this instance.', $body['detail']);
        self::assertSame('instance_access_denied', $body['code']);
        self::assertSame($body['detail'], $body['error']);
    }

    public function testOwnInstanceAndSingleInstanceFallback(): void
    {
        $own = $this->createInstance('own');
        $this->createUser('admin@example.com', [$own], 'ROLE_ADMIN');
        $token = $this->json($this->login('admin@example.com', mobile: true))['token'];

        $this->client->request('GET', '/auth/users', server: [
            'HTTP_AUTHORIZATION' => 'Bearer ' . $token,
            'HTTP_X_INSTANCE_ID' => (string) $own->getId(),
        ]);
        self::assertSame(200, $this->client->getResponse()->getStatusCode());

        // No header: the only instance of the user is used.
        $this->client->request('GET', '/auth/users', server: ['HTTP_AUTHORIZATION' => 'Bearer ' . $token]);
        self::assertSame(200, $this->client->getResponse()->getStatusCode());
    }

    public function testMultiInstanceUserMustChooseInstance(): void
    {
        $a = $this->createInstance('alpha');
        $b = $this->createInstance('beta');
        $this->createUser('admin@example.com', [$a, $b], 'ROLE_ADMIN');
        $token = $this->json($this->login('admin@example.com', mobile: true))['token'];

        $this->client->request('GET', '/auth/users', server: ['HTTP_AUTHORIZATION' => 'Bearer ' . $token]);
        self::assertSame(400, $this->client->getResponse()->getStatusCode());

        $this->client->request('GET', '/auth/users', server: [
            'HTTP_AUTHORIZATION' => 'Bearer ' . $token,
            'HTTP_X_INSTANCE_ID' => (string) $b->getId(),
        ]);
        self::assertSame(200, $this->client->getResponse()->getStatusCode());
    }
}
