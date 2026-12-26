<?php

declare(strict_types=1);

namespace App\Tests\Functional;

use App\Entity\CheckoutInvite;

/**
 * Backlog F1 #1: checkout starts a session exactly like login (K1).
 */
final class CheckoutSessionTest extends AuthWebTestCase
{
    /** @return array<string, string> */
    private function payload(string $subdomain): array
    {
        return [
            'instanceName'      => 'Acme',
            'instanceSubdomain' => $subdomain,
            'adminEmail'        => $subdomain . '@example.com',
            'adminPassword'     => 'Secret123!',
        ];
    }

    private function invite(string $hash): void
    {
        $invite = (new CheckoutInvite())->setHash($hash);
        $this->em()->persist($invite);
        $this->em()->flush();
    }

    public function testWebCheckoutSetsSessionCookies(): void
    {
        $this->invite(str_repeat('a', 64));

        $response = $this->postJson('/auth/checkout/' . str_repeat('a', 64), $this->payload('acme'));

        self::assertSame(201, $response->getStatusCode(), (string) $response->getContent());
        $body = $this->json($response);
        self::assertEqualsCanonicalizing(['message', 'instanceId', 'subdomain', 'user', 'refreshExpiresAt'], array_keys($body));
        self::assertSame('acme', $body['subdomain']);
        self::assertSame($body['instanceId'], $body['user']['instanceId']);
        self::assertNotNull($this->cookie($response, 'jwt_token', '/'));
        self::assertNotNull($this->cookie($response, 'refresh_token', '/auth/token'));

        // The new admin is logged in through the cookie.
        $this->client->request('GET', '/auth/me');
        self::assertSame(200, $this->client->getResponse()->getStatusCode());
        self::assertSame('acme@example.com', $this->json($this->client->getResponse())['user']['email']);
    }

    public function testMobileCheckoutReturnsTokens(): void
    {
        $this->invite(str_repeat('b', 64));

        $response = $this->postJson(
            '/auth/checkout/' . str_repeat('b', 64),
            $this->payload('beta'),
            ['HTTP_X_CLIENT_TYPE' => 'mobile'],
        );

        self::assertSame(201, $response->getStatusCode());
        $body = $this->json($response);
        self::assertIsString($body['token']);
        self::assertSame(64, strlen($body['refresh_token']));
        self::assertSame([], $response->headers->getCookies());

        $refresh = $this->postJson('/auth/token/refresh', ['refresh_token' => $body['refresh_token']], ['HTTP_X_CLIENT_TYPE' => 'mobile']);
        self::assertSame(200, $refresh->getStatusCode());
    }

    public function testUsedInviteIsRejected(): void
    {
        $this->invite(str_repeat('c', 64));
        $this->postJson('/auth/checkout/' . str_repeat('c', 64), $this->payload('gamma'));

        $again = $this->postJson('/auth/checkout/' . str_repeat('c', 64), $this->payload('delta'));

        self::assertSame(404, $again->getStatusCode());
    }
}
