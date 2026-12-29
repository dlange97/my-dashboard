<?php

declare(strict_types=1);

namespace App\Tests\Functional;

use MyDashboard\Shared\Message\UserDeactivated;
use MyDashboard\Shared\Security\Revocation\RevokedUserStore;
use MyDashboard\Shared\Security\Revocation\UserDeactivatedHandler;

/**
 * K33 / SR-L19: after UserDeactivated, every access JWT of that user issued at or before the deactivation gets 401;
 * other users and tokens issued later are untouched. The same shared listener runs in events and notification.
 */
final class RevokedUserTest extends DashboardWebTestCase
{
    public function testOldTokenIsRefusedAfterDeactivation(): void
    {
        $token = $this->token('owner');
        $other = $this->token('user-a');
        self::assertSame(200, $this->api('GET', '/dashboard/todos', $token)->getStatusCode());

        $this->handler()(new UserDeactivated('owner', time()));

        $refused = $this->api('GET', '/dashboard/todos', $token);
        self::assertSame(401, $refused->getStatusCode());
        self::assertStringContainsString('application/problem+json', (string) $refused->headers->get('Content-Type'));
        self::assertSame(200, $this->api('GET', '/dashboard/todos', $other)->getStatusCode(), 'other users keep working');
        self::assertSame(401, $this->api('POST', '/dashboard/todos', $token, ['text' => 'x'])->getStatusCode(), 'writes too');
    }

    public function testTokenIssuedAfterTheDeactivationIsAccepted(): void
    {
        // Reactivated later and logged in again: the new JWT is newer than the revocation.
        $this->handler()(new UserDeactivated('user-a', time() - 30));

        self::assertSame(200, $this->api('GET', '/dashboard/todos', $this->token('user-a'))->getStatusCode());
    }

    public function testRevocationNeverMovesBackAndBadMessagesAreDropped(): void
    {
        $store = static::getContainer()->get(RevokedUserStore::class);
        self::assertInstanceOf(RevokedUserStore::class, $store);
        $now = time();
        $this->handler()(new UserDeactivated('user-b', $now));
        $this->handler()(new UserDeactivated('user-b', $now - 100));
        $store->reset();
        self::assertSame($now, $store->revokedAt('user-b'));

        $this->handler()(new UserDeactivated("bad\nid", $now));
        $this->handler()(new UserDeactivated('user-c', 0));
        $store->reset();
        self::assertNull($store->revokedAt('user-c'));
        self::assertSame(1, (int) $this->em()->getConnection()->fetchOne("SELECT COUNT(*) FROM revoked_user WHERE user_id = 'user-b'"));
    }

    private function handler(): UserDeactivatedHandler
    {
        $handler = static::getContainer()->get(UserDeactivatedHandler::class);
        self::assertInstanceOf(UserDeactivatedHandler::class, $handler);

        return $handler;
    }
}
