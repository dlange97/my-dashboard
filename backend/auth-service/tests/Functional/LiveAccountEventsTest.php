<?php

declare(strict_types=1);

namespace App\Tests\Functional;

use App\Entity\Instance;
use App\Entity\RoleDefinition;
use App\Entity\User;
use MyDashboard\Shared\Message\LiveChange;
use MyDashboard\Shared\Message\UserDeactivated;
use App\Service\UserDeactivationRelay;
use Symfony\Component\Messenger\Transport\InMemory\InMemoryTransport;

/**
 * L2: E9-E13 from auth-service (account topics `/u/{user}`, K34 permission topics) and K33 UserDeactivated.
 * No names or e-mails in any envelope; `actorId` always null.
 */
final class LiveAccountEventsTest extends AuthApiTestCase
{
    protected function setUp(): void
    {
        parent::setUp();
        // One container for the whole test (same transports between requests).
        $this->client->disableReboot();
    }

    public function testProfileChangeGoesToTheUserAndTheDirectory(): void
    {
        $uid = $this->member('anna@alpha.test', ['ROLE_USER']);
        $token = $this->tokenFor('anna@alpha.test');
        $this->live();

        self::assertSame(200, $this->call($token, 'PATCH', '/auth/me', ['firstName' => 'Annabelle'])->getStatusCode());

        $sent = $this->byEvent($this->live());
        self::assertSame(['/u/' . $uid], $sent['ProfileChanged']->topics);
        self::assertSame('profile', $sent['ProfileChanged']->envelope['resourceType']);
        self::assertSame(['/i/' . $this->instanceId() . '/perm/users.view'], $sent['InstanceDirectoryChanged']->topics);
        self::assertSame('users', $sent['InstanceDirectoryChanged']->envelope['resourceType']);
        foreach ($sent as $change) {
            self::assertNull($change->envelope['actorId']);
            self::assertStringNotContainsString('Annabelle', (string) json_encode($change->envelope));
            self::assertStringNotContainsString('anna@', (string) json_encode($change->envelope));
        }

        // A layout change is a profile change, but not a directory change.
        $this->call($token, 'PATCH', '/auth/me', ['dashboardLayout' => ['order' => ['todos'], 'scales' => [], 'hidden' => []]]);
        self::assertSame(['ProfileChanged'], array_keys($this->byEvent($this->live())));
    }

    public function testRoleChangeSendsPermissionsChanged(): void
    {
        $this->member('admin@alpha.test', ['ROLE_ADMIN']);
        $uid = $this->member('bob@alpha.test', ['ROLE_USER']);
        $admin = $this->tokenFor('admin@alpha.test');
        $this->live();

        self::assertSame(200, $this->call($admin, 'PATCH', '/auth/users/' . $uid . '/role', ['role' => 'ROLE_MANAGER'])->getStatusCode());

        $sent = $this->byEvent($this->live());
        self::assertSame(['InstanceDirectoryChanged', 'PermissionsChanged'], array_keys($sent));
        self::assertSame(['/u/' . $uid], $sent['PermissionsChanged']->topics);
        self::assertSame([], $sent['PermissionsChanged']->originTopics, 'the admin is not the target: no origin');
    }

    public function testPermissionsOfAHeldRoleChange(): void
    {
        $this->member('root@alpha.test', ['ROLE_ADMIN', 'ROLE_PLATFORM']);
        $this->customRole('ROLE_HR', ['dashboard.view']);
        $holder = $this->member('hr@alpha.test', ['ROLE_HR']);
        $this->member('other@alpha.test', ['ROLE_USER']);
        $root = $this->tokenFor('root@alpha.test');
        $roleId = $this->em()->getRepository(RoleDefinition::class)->findOneBy(['slug' => 'ROLE_HR'])?->getId();
        $this->live();

        $response = $this->call($root, 'PUT', '/auth/roles/' . $roleId, ['permissions' => ['dashboard.view', 'users.view']]);
        self::assertSame(200, $response->getStatusCode(), (string) $response->getContent());

        $sent = $this->byEvent($this->live());
        self::assertSame(['/u/' . $holder], $sent['PermissionsChanged']->topics, 'only the holders of the role');
    }

    public function testDeactivationSendsE12E11AndUserDeactivated(): void
    {
        $this->member('admin@alpha.test', ['ROLE_ADMIN']);
        $uid = $this->member('carl@alpha.test', ['ROLE_USER']);
        $admin = $this->tokenFor('admin@alpha.test');
        $this->live();
        $this->userEvents();
        $before = time();

        self::assertSame(204, $this->call($admin, 'DELETE', '/auth/users/' . $uid)->getStatusCode());

        $sent = $this->byEvent($this->live());
        self::assertSame(['InstanceDirectoryChanged', 'MembershipChanged', 'UserDeactivated'], array_keys($sent));
        self::assertSame(['/u/' . $uid], $sent['UserDeactivated']->topics);
        self::assertSame('account', $sent['UserDeactivated']->envelope['resourceType']);
        self::assertSame(['/u/' . $uid], $sent['MembershipChanged']->topics);

        $revocations = $this->userEvents();
        self::assertCount(1, $revocations);
        self::assertSame($uid, $revocations[0]->userId);
        // L2-14: at = deactivation + 2 s margin; L2-04: the outbox row is gone once the event was accepted.
        self::assertGreaterThanOrEqual($before + UserDeactivationRelay::AT_MARGIN_SECONDS, $revocations[0]->at);
        self::assertLessThanOrEqual(time() + UserDeactivationRelay::AT_MARGIN_SECONDS, $revocations[0]->at);
        self::assertSame(0, (int) $this->em()->getConnection()->fetchOne('SELECT COUNT(*) FROM user_deactivation_outbox WHERE user_id = ?', [$uid]));
    }

    public function testMembershipChangeReachesTheUserAndBothDirectories(): void
    {
        $uid = $this->member('dana@alpha.test', ['ROLE_USER']);
        $beta = $this->createInstance('beta');
        $this->live();

        $user = $this->em()->find(User::class, $uid);
        self::assertNotNull($user);
        $user->addInstance($this->em()->find(Instance::class, $beta->getId()) ?? $beta);
        $this->em()->flush();

        $sent = $this->live();
        $byEvent = $this->byEvent($sent);
        self::assertSame(['/u/' . $uid], $byEvent['MembershipChanged']->topics);
        $directories = array_merge(...array_map(
            static fn (LiveChange $c): array => $c->topics,
            array_values(array_filter($sent, static fn (LiveChange $c): bool => $c->envelope['event'] === 'InstanceDirectoryChanged')),
        ));
        sort($directories);
        $expected = ['/i/' . $this->instanceId() . '/perm/users.view', '/i/' . $beta->getId() . '/perm/users.view'];
        sort($expected);
        self::assertSame($expected, $directories);
    }

    public function testAccessRequestReachesOnlyThePermissionTopic(): void
    {
        $this->live();
        $response = $this->postJson('/auth/request-access', ['email' => 'new@x.test', 'subdomain' => 'alpha']);
        self::assertSame(202, $response->getStatusCode());

        $sent = $this->live();
        self::assertCount(1, $sent);
        self::assertSame(['/i/' . $this->instanceId() . '/perm/access-requests'], $sent[0]->topics);
        self::assertSame('access-requests', $sent[0]->envelope['resourceType']);
        self::assertNull($sent[0]->envelope['resourceId']);
        self::assertStringNotContainsString('new@x.test', (string) json_encode($sent[0]->envelope));
    }

    /**
     * @param list<LiveChange> $changes
     *
     * @return array<string, LiveChange>
     */
    private function byEvent(array $changes): array
    {
        $out = [];
        foreach ($changes as $change) {
            $out[(string) $change->envelope['event']] = $change;
        }
        ksort($out);

        return $out;
    }

    /** @return list<LiveChange> */
    private function live(): array
    {
        return array_values(array_filter($this->drain('messenger.transport.live'), static fn (object $m): bool => $m instanceof LiveChange));
    }

    /** @return list<UserDeactivated> */
    private function userEvents(): array
    {
        return array_values(array_filter($this->drain('messenger.transport.user_events'), static fn (object $m): bool => $m instanceof UserDeactivated));
    }

    /** @return list<object> */
    private function drain(string $id): array
    {
        $transport = static::getContainer()->get($id);
        self::assertInstanceOf(InMemoryTransport::class, $transport);
        $messages = array_map(static fn ($e): object => $e->getMessage(), $transport->getSent());
        $transport->reset();

        return $messages;
    }
}
