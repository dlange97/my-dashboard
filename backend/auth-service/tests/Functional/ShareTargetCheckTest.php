<?php

declare(strict_types=1);

namespace App\Tests\Functional;

use App\Entity\User;
use Symfony\Component\HttpFoundation\Response;

/**
 * SR-C21: GET /auth/users/exists/{id}, the share target check used by dashboard and events
 * (MyDashboard\Shared\Sharing\ShareTargetVerifier) with the caller's own token and X-Instance-Id.
 */
final class ShareTargetCheckTest extends AuthWebTestCase
{
    private function check(string $token, string $instanceId, string $userId): Response
    {
        $this->client->request('GET', '/auth/users/exists/' . $userId, server: [
            'HTTP_AUTHORIZATION' => 'Bearer ' . $token,
            'HTTP_X_INSTANCE_ID' => $instanceId,
        ]);

        return $this->client->getResponse();
    }

    public function testOnlyAnActiveMemberOfTheRequestedInstanceExists(): void
    {
        $a = $this->createInstance('alpha');
        $b = $this->createInstance('beta');
        $this->createUser('owner@example.com', [$a]);
        $member   = $this->createUser('member@example.com', [$a]);
        $foreign  = $this->createUser('foreign@example.com', [$b]);
        $inactive = $this->createUser('inactive@example.com', [$a], status: User::STATUS_INACTIVE);
        $token    = (string) $this->json($this->login('owner@example.com', mobile: true))['token'];

        $member->setFirstName('Anna');
        $member->setLastName('Nowak');
        $this->em()->flush();

        $expected = [
            (string) $member->getId()   => true,
            (string) $foreign->getId()  => false,
            (string) $inactive->getId() => false,
            'no-such-user'              => false,
        ];
        foreach ($expected as $userId => $exists) {
            $response = $this->check($token, (string) $a->getId(), (string) $userId);
            self::assertSame(200, $response->getStatusCode(), (string) $userId);
            // A1 (checklist participants): the name of an active member only (the same data /auth/users/options gives).
            self::assertSame($exists ? ['exists' => true, 'displayName' => 'Anna Nowak'] : ['exists' => false], $this->json($response), (string) $userId);
        }

        // The caller cannot ask about an instance it does not belong to.
        $denied = $this->check($token, (string) $b->getId(), (string) $foreign->getId());
        self::assertSame(403, $denied->getStatusCode());
        self::assertSame('instance_access_denied', $this->json($denied)['code']);
        self::assertStringContainsString('no-store', (string) $denied->headers->get('Cache-Control'));
    }

    /** W10-04: the id is anchored at the very end (no trailing newline), malformed ids never reach the controller. */
    public function testMalformedIdsAreNotRouted(): void
    {
        $a = $this->createInstance('alpha');
        $this->createUser('owner@example.com', [$a]);
        $token = (string) $this->json($this->login('owner@example.com', mobile: true))['token'];

        foreach (['abc%0A', 'abc%0a', str_repeat('a', 65), 'a.b'] as $id) {
            self::assertSame(404, $this->check($token, (string) $a->getId(), $id)->getStatusCode(), $id);
        }
    }
}
