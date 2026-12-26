<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Tests\Live;

use MyDashboard\Shared\Live\LiveChangeFactory;
use MyDashboard\Shared\Live\LiveEnvelope;
use MyDashboard\Shared\Live\LiveEvent;
use MyDashboard\Shared\Live\LiveRequestContext;
use MyDashboard\Shared\Live\LiveResource;
use MyDashboard\Shared\Security\JwtUser;
use PHPUnit\Framework\TestCase;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\RequestStack;
use Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorage;
use Symfony\Component\Security\Core\Authentication\Token\UsernamePasswordToken;

final class LiveChangeFactoryTest extends TestCase
{
    public function testActorCopyCarriesTheOriginAndTheOthersDoNot(): void
    {
        $factory = $this->factory('owner', 'tab-12345678');
        $note = new LiveResource(LiveEnvelope::TYPE_NOTE, '7', 'inst', 'owner', ['bob'], 4);

        $changes = $factory->forResources([['event' => LiveEvent::ResourceUpdated, 'resource' => $note, 'recipients' => ['owner', 'bob']]]);

        self::assertCount(1, $changes);
        self::assertSame(['/i/inst/u/owner', '/i/inst/u/bob'], $changes[0]->topics);
        self::assertSame(['/i/inst/u/owner'], $changes[0]->originTopics);
        self::assertSame('tab-12345678', $changes[0]->originId);
        self::assertSame('owner', $changes[0]->envelope['actorId']);
        self::assertSame(4, $changes[0]->envelope['version']);
        self::assertArrayNotHasKey('originId', $changes[0]->envelope, 'the publisher adds it to the actor copy only');
    }

    public function testActorOutsideTheResourceIsNotNamed(): void
    {
        $factory = $this->factory('admin', null);
        $note = new LiveResource(LiveEnvelope::TYPE_NOTE, '7', 'inst', 'owner', [], 4);

        $changes = $factory->forResources([['event' => LiveEvent::ResourceUpdated, 'resource' => $note, 'recipients' => ['owner']]]);

        self::assertNull($changes[0]->envelope['actorId']);
        self::assertSame([], $changes[0]->originTopics);
    }

    public function testRevokedUserGetsOnlyTheRevocation(): void
    {
        $factory = $this->factory('owner', null);
        $note = new LiveResource(LiveEnvelope::TYPE_NOTE, '7', 'inst', 'owner', [], 5);
        $revoked = new LiveResource(LiveEnvelope::TYPE_NOTE, '7', 'inst', 'owner');

        $changes = $factory->forResources([
            ['event' => LiveEvent::ResourceUpdated, 'resource' => $note, 'recipients' => ['owner', 'ex']],
            ['event' => LiveEvent::ResourceAccessRevoked, 'resource' => $revoked, 'recipients' => ['ex']],
        ]);

        $byEvent = [];
        foreach ($changes as $c) {
            $byEvent[$c->envelope['event']] = $c;
        }
        self::assertSame(['/i/inst/u/owner'], $byEvent['ResourceUpdated']->topics);
        self::assertSame(['/i/inst/u/ex'], $byEvent['ResourceAccessRevoked']->topics);
        self::assertNull($byEvent['ResourceAccessRevoked']->envelope['version']);
        self::assertNull($byEvent['ResourceAccessRevoked']->envelope['actorId']);
    }

    public function testMoreThanFiftyResourcesBecomeOneBulkEvent(): void
    {
        $factory = $this->factory(null, null);
        $records = [];
        for ($i = 1; $i <= 200; ++$i) {
            $records[] = ['event' => LiveEvent::ResourceUpdated, 'resource' => new LiveResource(LiveEnvelope::TYPE_TODO, (string) $i, 'inst', 'u1', [], 2), 'recipients' => ['u1']];
        }
        $records[] = ['event' => LiveEvent::ResourceUpdated, 'resource' => new LiveResource(LiveEnvelope::TYPE_TODO, '999', 'inst', 'u2', [], 2), 'recipients' => ['u2']];

        $changes = $factory->forResources($records);

        self::assertCount(2, $changes);
        self::assertNull($changes[0]->envelope['resourceId'], 'bulk = resourceId null');
        self::assertSame(['/i/inst/u/u1'], $changes[0]->topics);
        self::assertSame('999', $changes[1]->envelope['resourceId']);
    }

    public function testOneMessagePerResourceAndStrongestEvent(): void
    {
        $factory = $this->factory(null, null);
        $todo = new LiveResource(LiveEnvelope::TYPE_TODO, '1', 'inst', 'u1', [], 3);

        $changes = $factory->forResources([
            ['event' => LiveEvent::ResourceCreated, 'resource' => $todo, 'recipients' => ['u1']],
            ['event' => LiveEvent::ResourceUpdated, 'resource' => $todo, 'recipients' => ['u1']],
        ]);

        self::assertCount(1, $changes);
        self::assertSame('ResourceCreated', $changes[0]->envelope['event']);
    }

    public function testRecipientsAreSplitIntoHundreds(): void
    {
        $factory = $this->factory(null, null);
        $users = array_map(static fn (int $i): string => 'u' . $i, range(1, 150));

        $changes = $factory->forInstanceUsers(LiveEvent::ChecklistFeedAdvanced, LiveEnvelope::TYPE_CHECKLIST, 'inst', $users);

        self::assertCount(2, $changes);
        self::assertCount(100, $changes[0]->topics);
        self::assertSame($changes[0]->envelope, $changes[1]->envelope);
    }

    public function testAccountAndPermissionTopics(): void
    {
        $factory = $this->factory(null, null);

        self::assertSame(['/u/u1'], $factory->forUsers(LiveEvent::UserDeactivated, LiveEnvelope::TYPE_ACCOUNT, ['u1', 'bad/id'])[0]->topics);
        self::assertSame(['/i/inst/perm/users.view'], $factory->forPermission(LiveEnvelope::TYPE_USERS, 'inst', 'users.view')[0]->topics);
    }

    private function factory(?string $actorId, ?string $originId): LiveChangeFactory
    {
        $tokens = new TokenStorage();
        if ($actorId !== null) {
            $user = new JwtUser($actorId, $actorId . '@x.test', null, null, ['ROLE_USER'], []);
            $tokens->setToken(new UsernamePasswordToken($user, 'api', $user->getRoles()));
        }
        $stack = new RequestStack();
        $request = new Request();
        if ($originId !== null) {
            $request->headers->set('X-Client-Origin', $originId);
        }
        $stack->push($request);

        return new LiveChangeFactory(new LiveRequestContext($tokens, $stack));
    }
}
