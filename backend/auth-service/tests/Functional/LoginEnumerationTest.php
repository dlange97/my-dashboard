<?php

declare(strict_types=1);

namespace App\Tests\Functional;

use App\Entity\User;

/**
 * SEC-04: unknown account, wrong password, inactive account (with a wrong AND with the right
 * password) and an invited account without a password answer identically.
 */
final class LoginEnumerationTest extends AuthApiTestCase
{
    public function testEveryFailureLooksTheSame(): void
    {
        $this->createUser('active@alpha.test', [$this->instance], 'ROLE_USER', $this->instanceId());
        $this->createUser('off@alpha.test', [$this->instance], 'ROLE_USER', $this->instanceId(), User::STATUS_INACTIVE);
        $this->createUser('invited@alpha.test', [$this->instance], 'ROLE_USER', $this->instanceId(), User::STATUS_INVITED)->setPassword(null);
        $this->em()->flush();

        $attempts = [
            'unknown'               => ['ghost@alpha.test', 'Wrong-pass-1'],
            'wrong password'        => ['active@alpha.test', 'Wrong-pass-1'],
            'inactive, wrong pass'  => ['off@alpha.test', 'Wrong-pass-1'],
            'inactive, right pass'  => ['off@alpha.test', self::PASSWORD],
            'invited, no password'  => ['invited@alpha.test', 'Wrong-pass-1'],
        ];

        $seen = [];
        foreach ($attempts as $label => [$email, $password]) {
            $response = $this->postJson('/auth/login', ['email' => $email, 'password' => $password]);
            $body = $this->json($response);
            self::assertSame(401, $response->getStatusCode(), $label);
            self::assertStringNotContainsString('inactive', strtolower((string) $response->getContent()), $label);
            $seen[$label] = [$response->getStatusCode(), $body['detail'] ?? null, $body['error'] ?? null];
        }

        self::assertCount(1, array_unique(array_map('serialize', $seen)), 'Responses differ: ' . json_encode($seen));
    }

    public function testCorrectCredentialsStillWork(): void
    {
        $this->createUser('active@alpha.test', [$this->instance], 'ROLE_USER', $this->instanceId());

        self::assertSame(200, $this->login('active@alpha.test')->getStatusCode());
    }

    public function testUnknownUserCostsAPasswordVerificationLikeARealOne(): void
    {
        // The decoy carries a real hash, so Symfony verifies a password against it (equal work).
        $provider = static::getContainer()->get(\App\Security\LoginUserProvider::class);
        $decoy = $provider->loadUserByIdentifier('nobody@alpha.test');

        self::assertInstanceOf(User::class, $decoy);
        self::assertFalse($decoy->isActive());
        self::assertStringStartsWith('$', (string) $decoy->getPassword());
        $hasher = static::getContainer()->get('security.user_password_hasher');
        self::assertFalse($hasher->isPasswordValid($decoy, self::PASSWORD));
        self::assertFalse($hasher->isPasswordValid($decoy, ''));
    }

    public function testDecoyNeverAuthenticatesTheJwtFirewall(): void
    {
        // The JWT firewall must keep rejecting unknown identities (it does not use the login provider).
        $this->client->request('GET', '/auth/me', server: ['HTTP_AUTHORIZATION' => 'Bearer invalid.token.value']);
        self::assertSame(401, $this->client->getResponse()->getStatusCode());
    }

    public function testDeactivatedAccountCannotUseItsAccessToken(): void
    {
        $this->member('boss@alpha.test', ['ROLE_ADMIN']);
        $victimId = $this->member('victim@alpha.test', ['ROLE_USER']);
        $victimToken = $this->tokenFor('victim@alpha.test');
        $adminToken = $this->tokenFor('boss@alpha.test');

        self::assertSame(200, $this->call($victimToken, 'GET', '/auth/me')->getStatusCode());
        self::assertSame(204, $this->call($adminToken, 'DELETE', '/auth/users/' . $victimId)->getStatusCode());
        self::assertSame(401, $this->call($victimToken, 'GET', '/auth/me')->getStatusCode());
    }
}
