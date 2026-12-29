<?php

declare(strict_types=1);

namespace App\Tests\Functional\Checklist;

use App\Checklist\ChecklistRateLimiter;
use App\Checklist\CursorCodec;
use App\Tests\Support\AuthServiceFake;

/** GET /dashboard/checklists/changes: current access, revocation without content, signed cursor, paging (SR-C11/C12/C15, UX A6/A7). */
final class ChecklistFeedTest extends ChecklistTestCase
{
    private const SENTINEL = 'SENTINEL-7f3c9a';

    public function testUnshareLeavesOnlyAccessRevokedAndLaterChangesStayHidden(): void
    {
        $fixture = $this->createTemplate(title: 'Trip ' . self::SENTINEL);
        $run = $this->startRun($fixture);
        AuthServiceFake::user('user-b', [self::INSTANCE_A], true, 'Bea Nowak');
        self::assertSame(200, $this->share($fixture['template'], 'user-b')->getStatusCode());

        $tokenB = $this->token('user-b');
        $before = $this->drain($tokenB);
        $keys = self::keys($before['changes']);
        self::assertContains('upsert:template:' . $fixture['template'], $keys);
        self::assertContains('upsert:run:' . $run['run'], $keys);
        self::assertContains('upsert:run_item:' . $run['runItems'][0], $keys);

        self::assertSame(200, $this->unshare($fixture['template'], 'user-b')->getStatusCode());
        $this->apply($this->token(), $this->op('item.update', $fixture['items'][0], ['text' => 'After ' . self::SENTINEL], ['text' => 'Item 0']));
        $this->apply($this->token(), $this->op('run_item.set_state', $run['runItems'][0], ['state' => 'checked'], ['state' => 'unchecked']));

        $after = $this->changes($tokenB, $before['cursor']);
        self::assertSame([['kind' => 'access_revoked', 'entityType' => 'template', 'entityId' => $fixture['template'], 'rootId' => $fixture['template']]], $after['changes']);
        self::assertStringNotContainsString(self::SENTINEL, (string) $this->client->getResponse()->getContent());

        // C never had access: nothing at all, not even tombstones, from a full download or from the log.
        $tokenC = $this->token('user-c');
        $all = $this->drain($tokenC);
        self::assertSame([], $all['changes']);
        $this->apply($this->token(), $this->op('item.delete', $fixture['items'][1]));
        self::assertSame([], $this->changes($tokenC, $all['cursor'])['changes']);
        self::assertStringNotContainsString(self::SENTINEL, (string) $this->client->getResponse()->getContent());
    }

    public function testAShareDeliversTheTemplateAndItsRunsToTheRecipient(): void
    {
        $fixture = $this->createTemplate();
        $run = $this->startRun($fixture);
        $tokenB = $this->token('user-b');
        $start = $this->drain($tokenB);
        self::assertSame([], $start['changes']);

        AuthServiceFake::user('user-b', [self::INSTANCE_A], true, 'Bea Nowak');
        self::assertSame(200, $this->share($fixture['template'], 'user-b')->getStatusCode());
        $page = $this->drain($tokenB, $start['cursor']);
        $keys = self::keys($page['changes']);
        foreach (['template:' . $fixture['template'], 'section:' . $fixture['section'], 'item:' . $fixture['items'][0], 'run:' . $run['run'], 'run_item:' . $run['runItems'][1]] as $key) {
            self::assertContains('upsert:' . $key, $keys);
        }
        $template = array_values(array_filter($page['changes'], static fn(array $c): bool => $c['entityType'] === 'template'))[0]['data'];
        self::assertNull($template['sharedWithUserIds'], 'Only the owner sees the share list.');
        self::assertContains(['userId' => 'user-b', 'displayName' => 'Bea Nowak', 'initials' => 'BN'], $template['participants']);
    }

    public function testTrashCollapsesTheContentAndRestoreBringsItBack(): void
    {
        $fixture = $this->createTemplate();
        $run = $this->startRun($fixture);
        $token = $this->token();
        $cursor = $this->drain($token)['cursor'];

        self::assertSame('applied', $this->apply($token, $this->op('template.delete', $fixture['template']))['status']);
        $trashed = $this->drain($token, $cursor);
        $keys = self::keys($trashed['changes']);
        self::assertContains('delete:template:' . $fixture['template'], $keys);
        self::assertContains('delete:item:' . $fixture['items'][0], $keys);
        self::assertNotContains('delete:run:' . $run['run'], $keys, 'Runs stay while the template is in the trash.');

        $restore = $this->api('POST', '/dashboard/checklists/templates/' . $fixture['template'] . '/restore', $token);
        self::assertSame(200, $restore->getStatusCode());
        self::assertContains('upsert:item:' . $fixture['items'][0], self::keys($this->drain($token, $trashed['cursor'])['changes']));
    }

    public function testCursorIsSignedAndBoundToUserAndInstance(): void
    {
        $this->createTemplate();
        $cursor = $this->changes($this->token())['cursor'];
        $send = function (string $token, string $cursor, string $instance = self::INSTANCE_A): int {
            $this->client->request('GET', '/dashboard/checklists/changes?cursor=' . rawurlencode($cursor), server: [
                'HTTP_AUTHORIZATION' => 'Bearer ' . $token, 'HTTP_X_INSTANCE_ID' => $instance,
            ]);

            return $this->client->getResponse()->getStatusCode();
        };

        $tampered = $cursor;
        $tampered[5] = $tampered[5] === 'A' ? 'B' : 'A';
        self::assertSame(400, $send($this->token(), $tampered));
        self::assertSame('invalid_cursor', $this->json($this->client->getResponse())['code']);
        self::assertSame(400, $send($this->token('user-b'), $cursor));
        self::assertSame(400, $send($this->token('user-a', instances: [self::INSTANCE_A, self::INSTANCE_B]), $cursor, self::INSTANCE_B));
        self::assertSame(400, $send($this->token(), 'not-a-cursor'));
        self::assertSame(200, $send($this->token(), $cursor));
        self::assertSame(400, $this->syncRaw($this->token('user-b'), [], $cursor)->getStatusCode());
    }

    public function testACursorOlderThanTheHorizonRequiresAReset(): void
    {
        /** @var CursorCodec $codec */
        $codec = static::getContainer()->get(CursorCodec::class);
        $old = $codec->encode('user-a', self::INSTANCE_A, ['m' => 'l', 's' => 0, 'k' => 0, 'l' => ''], time() - 91 * 86400);

        $page = $this->changes($this->token(), $old);
        self::assertTrue($page['resetRequired']);
        self::assertNull($page['cursor']);
        self::assertSame([], $page['changes']);
    }

    public function testSmallPagesDeliverEverythingWithAnEstimate(): void
    {
        $fixtures = [$this->createTemplate(items: 7), $this->createTemplate(items: 4)];
        $this->startRun($fixtures[0]);
        $token = $this->token();

        $first = $this->changes($token, null, self::INSTANCE_A, 3);
        self::assertCount(3, $first['changes']);
        self::assertTrue($first['hasMore']);
        self::assertSame(2 + 2 + 11 + 1 + 7, $first['estimatedTotal']);

        $all = $first['changes'];
        $cursor = $first['cursor'];
        do {
            $page = $this->changes($token, $cursor, self::INSTANCE_A, 3);
            self::assertLessThanOrEqual(3, count($page['changes']));
            array_push($all, ...$page['changes']);
            $cursor = $page['cursor'];
        } while ($page['hasMore']);

        $unique = array_unique(self::keys($all));
        self::assertCount(23, $unique);
    }

    public function testFullDownloadsAreLimited(): void
    {
        $token = $this->token();
        // 59 of the 60 per hour already spent; the 60th is a real download.
        static::getContainer()->get(ChecklistRateLimiter::class)->consume(ChecklistRateLimiter::RESET, 'user-a', self::INSTANCE_A, 59);
        $this->changes($token);
        $this->client->request('GET', '/dashboard/checklists/changes', server: ['HTTP_AUTHORIZATION' => 'Bearer ' . $token, 'HTTP_X_INSTANCE_ID' => self::INSTANCE_A]);
        self::assertSame(429, $this->client->getResponse()->getStatusCode());
        self::assertNotNull($this->client->getResponse()->headers->get('Retry-After'));
    }
}
