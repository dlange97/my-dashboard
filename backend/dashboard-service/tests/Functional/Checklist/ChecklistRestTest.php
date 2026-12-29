<?php

declare(strict_types=1);

namespace App\Tests\Functional\Checklist;

use App\Tests\Support\AuthServiceFake;
use MyDashboard\Shared\Message\ResourceShared;
use Symfony\Component\Messenger\Transport\InMemory\InMemoryTransport;

/** REST reads and the online administration: share, unshare, restore, trash, 404 policy, headers (SR-C3, C21, C23, C24, UX A1/A4/A10). */
final class ChecklistRestTest extends ChecklistTestCase
{
    public function testTemplateListCarriesTheSummary(): void
    {
        $fixture = $this->createTemplate(items: 3);
        $this->startRun($fixture);

        $list = $this->json($this->api('GET', '/dashboard/checklists/templates?page=1', $this->token()));
        self::assertSame(1, $list['pagination']['total']);
        $template = $list['items'][0];
        self::assertSame([3, 1, 1, 0], [$template['itemCount'], $template['sectionCount'], $template['activeRunCount'], $template['shareCount']]);
        self::assertSame('in_progress', $template['lastRun']['status']);
        self::assertSame([], $template['sharedWithUserIds']);
    }

    public function testInaccessibleAndMissingLookTheSame(): void
    {
        $fixture = $this->createTemplate();
        $run = $this->startRun($fixture);
        $stranger = $this->token('user-c');
        $other = $this->token('user-a', instances: [self::INSTANCE_A, self::INSTANCE_B]);

        $bodies = [];
        foreach (
            [
            ['/dashboard/checklists/templates/' . $fixture['template'], $stranger, self::INSTANCE_A],
            ['/dashboard/checklists/templates/' . self::id(), $stranger, self::INSTANCE_A],
            ['/dashboard/checklists/templates/' . $fixture['template'], $other, self::INSTANCE_B],
            ['/dashboard/checklists/runs/' . $run['run'], $stranger, self::INSTANCE_A],
            ['/dashboard/checklists/runs/' . self::id(), $stranger, self::INSTANCE_A],
            ['/dashboard/checklists/runs/' . $run['run'] . '/events', $stranger, self::INSTANCE_A],
            ['/dashboard/checklists/templates/' . strtoupper($fixture['template']), $this->token(), self::INSTANCE_A],
            ] as [$uri, $token, $instance]
        ) {
            $response = $this->api('GET', $uri, $token, null, $instance);
            self::assertSame(404, $response->getStatusCode(), $uri);
            $body = $this->json($response);
            $bodies[] = [$body['status'], $body['title']];
        }
        self::assertCount(1, array_unique($bodies, SORT_REGULAR));
    }

    public function testTemplateDetailHasVersionEtagAndNoCacheHeaders(): void
    {
        $fixture = $this->createTemplate();
        $response = $this->api('GET', '/dashboard/checklists/templates/' . $fixture['template'], $this->token());

        self::assertSame(200, $response->getStatusCode());
        self::assertSame('W/"' . $this->templateVersion($fixture['template']) . '"', $response->headers->get('ETag'));
        self::assertCount(2, $this->json($response)['items']);
        foreach ([$response, $this->api('GET', '/dashboard/checklists/templates/' . self::id(), $this->token()), $this->syncRaw($this->token(), [])] as $r) {
            self::assertStringContainsString('no-store', (string) $r->headers->get('Cache-Control'));
            foreach (['Authorization', 'Cookie', 'X-Instance-Id'] as $vary) {
                self::assertContains($vary, $r->getVary());
            }
        }
    }

    public function testShareVerifiesTheRecipientAndNotifiesOnce(): void
    {
        $fixture = $this->createTemplate(title: 'Trip');
        AuthServiceFake::user('user-b', [self::INSTANCE_A], true, 'Bea Nowak');
        AuthServiceFake::user('user-x', [self::INSTANCE_B]);

        $foreign = $this->share($fixture['template'], 'user-x');
        self::assertSame(422, $foreign->getStatusCode());
        self::assertSame('share_target_invalid', $this->json($foreign)['code']);

        $sent = function (): array {
            /** @var InMemoryTransport $transport */
            $transport = static::getContainer()->get('messenger.transport.async');

            return array_values(array_filter(array_map(static fn($e) => $e->getMessage(), $transport->getSent()), static fn($m) => $m instanceof ResourceShared));
        };
        self::assertSame(200, $this->share($fixture['template'], 'user-b')->getStatusCode());
        $shared = $sent();
        self::assertCount(1, $shared);
        self::assertSame([ResourceShared::TYPE_CHECKLIST, 'user-b'], [$shared[0]->resourceType, $shared[0]->recipientUserId]);
        self::assertSame(200, $this->share($fixture['template'], 'user-b')->getStatusCode());
        self::assertCount(0, $sent(), 'Sharing again publishes nothing.');
        $view = $this->json($this->api('GET', '/dashboard/checklists/templates/' . $fixture['template'], $this->token()));
        self::assertSame(['user-b'], $view['sharedWithUserIds']);

        AuthServiceFake::down();
        $down = $this->share($fixture['template'], 'user-c');
        self::assertSame(503, $down->getStatusCode());
        self::assertSame('auth_unavailable', $this->json($down)['code']);
    }

    public function testOnlyTheOwnerAdministersAndManageIsRequired(): void
    {
        $fixture = $this->createTemplate();
        AuthServiceFake::user('user-b', [self::INSTANCE_A]);
        self::assertSame(200, $this->share($fixture['template'], 'user-b')->getStatusCode());

        self::assertSame(404, $this->share($fixture['template'], 'user-c', 'user-b')->getStatusCode());
        self::assertSame(403, $this->api('POST', '/dashboard/checklists/templates/' . $fixture['template'] . '/share', $this->token('user-a', ['checklists.view']), ['userId' => 'user-c'])->getStatusCode());
        self::assertSame(403, $this->api('DELETE', '/dashboard/checklists/templates/' . $fixture['template'] . '/share/user-b', $this->token('user-a', ['checklists.view']))->getStatusCode());
        self::assertSame(403, $this->api('POST', '/dashboard/checklists/templates/' . $fixture['template'] . '/restore', $this->token('user-a', ['checklists.view']))->getStatusCode());
        self::assertSame(200, $this->api('GET', '/dashboard/checklists/templates/' . $fixture['template'], $this->token('user-b', ['checklists.view']))->getStatusCode());
    }

    public function testRunsHistoryTrashAndEvents(): void
    {
        $fixture = $this->createTemplate(title: 'Packing');
        $run = $this->startRun($fixture);
        AuthServiceFake::user('user-b', [self::INSTANCE_A]);
        self::assertSame(200, $this->share($fixture['template'], 'user-b')->getStatusCode());
        $this->apply($this->token('user-b'), $this->op('run_item.set_state', $run['runItems'][0], ['state' => 'checked'], ['state' => 'unchecked']));

        $history = $this->json($this->api('GET', '/dashboard/checklists/runs?templateId=' . $fixture['template'] . '&status=in_progress', $this->token('user-b')));
        self::assertSame(1, $history['pagination']['total']);
        self::assertSame(1, $history['items'][0]['checkedCount']);

        $events = $this->json($this->api('GET', '/dashboard/checklists/runs/' . $run['run'] . '/events', $this->token()));
        $byType = array_column($events['items'], null, 'type');
        self::assertSame(self::DEVICE, $byType['run_started']['deviceId'], 'Own event: own device id.');
        self::assertNull($byType['item_state_changed']['deviceId'], 'Another user\'s device stays hidden (SR-C19).');
        self::assertSame(['user-b', 'unchecked', 'checked'], [$byType['item_state_changed']['userId'], $byType['item_state_changed']['from'], $byType['item_state_changed']['to']]);

        self::assertSame('applied', $this->apply($this->token(), $this->op('run.delete', $run['run']))['status']);
        $trash = $this->json($this->api('GET', '/dashboard/checklists/runs?trash=1', $this->token()));
        self::assertSame('Packing', $trash['items'][0]['templateTitle']);
        self::assertSame(0, $this->json($this->api('GET', '/dashboard/checklists/runs?trash=1', $this->token('user-b')))['pagination']['total']);
        self::assertSame(404, $this->api('POST', '/dashboard/checklists/runs/' . $run['run'] . '/restore', $this->token('user-b'))->getStatusCode());
        self::assertSame(200, $this->api('POST', '/dashboard/checklists/runs/' . $run['run'] . '/restore', $this->token())->getStatusCode());
        self::assertSame(404, $this->api('POST', '/dashboard/checklists/runs/' . $run['run'] . '/restore', $this->token())->getStatusCode());
        self::assertSame(422, $this->api('GET', '/dashboard/checklists/runs?status=bogus', $this->token())->getStatusCode());
    }

    public function testTemplateTrashIsTheOwnersOnly(): void
    {
        $fixture = $this->createTemplate();
        AuthServiceFake::user('user-b', [self::INSTANCE_A]);
        self::assertSame(200, $this->share($fixture['template'], 'user-b')->getStatusCode());
        self::assertSame('applied', $this->apply($this->token(), $this->op('template.delete', $fixture['template']))['status']);

        self::assertSame(1, $this->json($this->api('GET', '/dashboard/checklists/templates?trash=1', $this->token()))['pagination']['total']);
        self::assertSame(0, $this->json($this->api('GET', '/dashboard/checklists/templates?trash=1', $this->token('user-b')))['pagination']['total']);
        self::assertSame(404, $this->api('GET', '/dashboard/checklists/templates/' . $fixture['template'], $this->token('user-b'))->getStatusCode());
        self::assertSame(404, $this->api('POST', '/dashboard/checklists/templates/' . $fixture['template'] . '/restore', $this->token('user-b'))->getStatusCode());
        self::assertSame(200, $this->api('POST', '/dashboard/checklists/templates/' . $fixture['template'] . '/restore', $this->token())->getStatusCode());
    }

    public function testShareIsRateLimitedPerOwner(): void
    {
        $fixture = $this->createTemplate();
        for ($i = 0; $i < 30; ++$i) {
            $this->unshare($fixture['template'], 'user-b');
            self::assertSame(200, $this->share($fixture['template'], 'user-b')->getStatusCode());
        }
        $limited = $this->share($fixture['template'], 'user-c');
        self::assertSame(429, $limited->getStatusCode());
        self::assertSame('rate_limited', $this->json($limited)['code']);
    }

    public function testCorsAllowsTheClientVersionHeaderAndExposesTheMinimum(): void
    {
        $this->client->request('OPTIONS', '/dashboard/checklists/sync', server: [
            'HTTP_ORIGIN' => 'http://localhost:5173',
            'HTTP_ACCESS_CONTROL_REQUEST_METHOD' => 'POST',
            'HTTP_ACCESS_CONTROL_REQUEST_HEADERS' => 'x-client-version, x-instance-id, authorization, content-type',
        ]);
        $response = $this->client->getResponse();
        self::assertStringContainsStringIgnoringCase('x-client-version', (string) $response->headers->get('Access-Control-Allow-Headers'));

        $this->client->request('GET', '/dashboard/checklists/templates', server: ['HTTP_ORIGIN' => 'http://localhost:5173', 'HTTP_AUTHORIZATION' => 'Bearer ' . $this->token(), 'HTTP_X_INSTANCE_ID' => self::INSTANCE_A]);
        self::assertStringContainsStringIgnoringCase('X-Min-Client-Version', (string) $this->client->getResponse()->headers->get('Access-Control-Expose-Headers'));
    }

    /** D1: the Tauri webview origins are allowed (without credentials); look-alikes are not. */
    public function testCorsAllowsTheDesktopWebviewOriginsWithoutCredentials(): void
    {
        $preflight = function (string $origin): \Symfony\Component\HttpFoundation\Response {
            $this->client->request('OPTIONS', '/dashboard/checklists/sync', server: [
                'HTTP_ORIGIN' => $origin, 'HTTP_ACCESS_CONTROL_REQUEST_METHOD' => 'POST',
                'HTTP_ACCESS_CONTROL_REQUEST_HEADERS' => 'authorization, content-type, x-instance-id, x-client-version',
            ]);

            return $this->client->getResponse();
        };
        foreach (['https://tauri.localhost', 'tauri://localhost'] as $origin) {
            $response = $preflight($origin);
            self::assertSame($origin, $response->headers->get('Access-Control-Allow-Origin'), $origin);
            self::assertNull($response->headers->get('Access-Control-Allow-Credentials'), $origin);
        }
        foreach (['http://tauri.localhost', 'tauri://localhost.evil.example', 'https://tauri.localhost.evil.example', 'null'] as $origin) {
            self::assertNull($preflight($origin)->headers->get('Access-Control-Allow-Origin'), $origin);
        }
    }
}
