<?php

declare(strict_types=1);

namespace App\Tests\Functional\Checklist;

use App\Checklist\AccessRule;
use App\Checklist\ChecklistOpType;

/**
 * SR-C1/C2/C3/C5 (3.8 point 1): every operation type × {view, view+manage} × {owner, recipient, stranger in the
 * instance, user of another instance}, plus a token without checklist permissions.
 */
final class ChecklistAuthorizationMatrixTest extends ChecklistTestCase
{
    private const VIEW = ['checklists.view'];
    private const FULL = ['checklists.view', 'checklists.manage'];

    public function testEveryOperationTypeHasAnExplicitDecision(): void
    {
        $manage = [];
        foreach (ChecklistOpType::cases() as $type) {
            self::assertContains($type->permission(), ['checklists.view', 'checklists.manage']);
            self::assertInstanceOf(AccessRule::class, $type->access());
            if ($type->permission() === 'checklists.view') {
                $manage[] = $type->value;
            }
            self::assertArrayHasKey($type->value, $this->builders(), 'No matrix case for ' . $type->value);
        }
        sort($manage);
        self::assertSame(['run.abandon', 'run.complete', 'run_item.set_state'], $manage);
        self::assertCount(21, ChecklistOpType::cases());
        self::assertNotContains('template.share', array_column(ChecklistOpType::cases(), 'value'), 'Sharing is REST only (SR-C3).');
    }

    public function testMatrix(): void
    {
        $base = $this->fixture();
        foreach ([self::VIEW, self::FULL] as $permissions) {
            foreach (['owner', 'recipient', 'stranger', 'otherInstance'] as $relation) {
                foreach ($this->builders() as $type => $build) {
                    static::getContainer()->get('cache.checklist_limiter_test')->clear(); // the matrix sends far more than 60 syncs a minute
                    $expected = $this->expectation(ChecklistOpType::from($type), $permissions, $relation);
                    $fixture = $expected === 'ok' ? $this->fixture() : $base;
                    [$user, $instance] = match ($relation) {
                        'owner'         => ['user-a', self::INSTANCE_A],
                        'recipient'     => ['user-b', self::INSTANCE_A],
                        'stranger'      => ['user-c', self::INSTANCE_A],
                        'otherInstance' => ['user-d', self::INSTANCE_B],
                    };
                    $op = $build($fixture, $instance);
                    $result = $this->apply($this->token($user, $permissions, [$instance]), $op, $instance);
                    $label = sprintf('%s as %s with %s', $type, $relation, implode('+', $permissions));
                    if ($expected === 'ok') {
                        self::assertContains($result['status'], ['applied', 'noop'], $label . ': ' . json_encode($result));
                    } else {
                        self::assertSame(['rejected', $expected], [$result['status'], $result['code'] ?? null], $label);
                        self::assertArrayNotHasKey('current', $expected === 'not_found' ? $result : []);
                    }
                }
            }
        }
    }

    public function testNoChecklistPermissionRejectsTheWholeRequest(): void
    {
        $token = $this->token('user-a', ['dashboard.view']);
        foreach (['POST' => '/dashboard/checklists/sync', 'GET' => '/dashboard/checklists/changes', 'PUT' => '/dashboard/checklists/sync', 'DELETE' => '/dashboard/checklists/sync', 'HEAD' => '/dashboard/checklists/templates'] as $method => $uri) {
            // Routed methods reach the firewall (403); a method without a route is refused by the router first (405).
            self::assertContains($this->api($method, $uri, $token, $method === 'POST' ? ['cursor' => null, 'ops' => []] : null)->getStatusCode(), in_array($method, ['PUT', 'DELETE'], true) ? [403, 405] : [403], $method . ' ' . $uri);
        }
    }

    public function testAccessLostBetweenTwoOperationsOfOneBatch(): void
    {
        $fixture = $this->fixture();
        $first = $this->op('run_item.set_state', $fixture['runItems'][0], ['state' => 'checked'], ['state' => 'unchecked']);
        $second = $this->op('run_item.set_state', $fixture['runItems'][1], ['state' => 'checked'], ['state' => 'unchecked']);

        $this->client->disableReboot(); // the listener must survive until the sync request
        $dispatcher = static::getContainer()->get('event_dispatcher');
        $db = $this->db();
        $dispatcher->addListener(\App\Checklist\ChecklistOpProcessed::class, static function (\App\Checklist\ChecklistOpProcessed $event) use ($first, $db, $fixture): void {
            if ($event->opId === $first['opId']) {
                $db->executeStatement("UPDATE checklist_template_share SET revoked_at = NOW() WHERE template_id = ? AND user_id = 'user-b'", [$fixture['template']]);
            }
        });

        $results = $this->sync($this->token('user-b', self::FULL), [$first, $second])['results'];
        self::assertSame('applied', $results[0]['status']);
        self::assertSame(['rejected', 'access_revoked'], [$results[1]['status'], $results[1]['code']]);
        self::assertArrayNotHasKey('current', $results[1]);
    }

    public function testRunDeleteNeedsCurrentAccessForTheStarter(): void
    {
        $fixture = $this->fixture();
        $run = $this->startRun(['template' => $fixture['template'], 'section' => $fixture['section'], 'items' => $fixture['items']], 'user-b');
        self::assertSame(200, $this->unshare($fixture['template'], 'user-b')->getStatusCode());

        $result = $this->apply($this->token('user-b', self::FULL), $this->op('run.delete', $run['run']));
        self::assertSame(['rejected', 'access_revoked'], [$result['status'], $result['code']]);
        self::assertSame('applied', $this->apply($this->token('user-a', self::FULL), $this->op('run.delete', $run['run']))['status']);
    }

    public function testOperationsForAnotherInstanceAreNotApplied(): void
    {
        $fixture = $this->fixture();
        // Header A, operation stamped with instance B.
        $result = $this->apply($this->token('user-a', self::FULL, [self::INSTANCE_A, self::INSTANCE_B]), $this->op('item.update', $fixture['items'][0], ['text' => 'X'], ['text' => 'Item 0'], self::INSTANCE_B));
        self::assertSame(['rejected', 'instance_mismatch'], [$result['status'], $result['code']]);
        // Header and operation B, records of A: not found.
        $result = $this->apply($this->token('user-a', self::FULL, [self::INSTANCE_A, self::INSTANCE_B]), $this->op('item.update', $fixture['items'][0], ['text' => 'X'], ['text' => 'Item 0'], self::INSTANCE_B), self::INSTANCE_B);
        self::assertSame('not_found', $result['code']);
        self::assertSame('Item 0', $this->db()->fetchOne('SELECT text FROM checklist_item WHERE id = ?', [$fixture['items'][0]]));
    }

    /** @param list<string> $permissions */
    private function expectation(ChecklistOpType $type, array $permissions, string $relation): string
    {
        if ($type->permission() === 'checklists.manage' && !in_array('checklists.manage', $permissions, true)) {
            return 'forbidden';
        }
        if ($type === ChecklistOpType::TemplateCreate) {
            return 'ok';
        }
        if ($relation === 'stranger' || $relation === 'otherInstance') {
            return 'not_found';
        }
        if ($relation === 'recipient' && in_array($type, [ChecklistOpType::TemplateDelete, ChecklistOpType::RunDelete], true)) {
            return 'forbidden';
        }

        return 'ok';
    }

    /** @return array{template: string, section: string, items: list<string>, run: string, runItems: list<string>, adHoc: string} */
    private function fixture(): array
    {
        $fixture = $this->createTemplate('user-a', 2);
        $run = $this->startRun($fixture);
        $adHoc = self::id();
        self::assertSame('applied', $this->apply($this->token(), $this->op('run_item.create', $adHoc, ['runId' => $run['run'], 'text' => 'Ad hoc', 'position' => 'z']))['status']);
        \App\Tests\Support\AuthServiceFake::user('user-b', [self::INSTANCE_A]);
        self::assertSame(200, $this->share($fixture['template'], 'user-b')->getStatusCode());

        return $fixture + $run + ['adHoc' => $adHoc];
    }

    /** @return array<string, callable(array<string, mixed>, string): array<string, mixed>> */
    private function builders(): array
    {
        $id = static fn(): string => self::id();

        return [
            'template.create'    => fn(array $f, string $i): array => $this->op('template.create', $id(), ['title' => 'New'], null, $i),
            'template.update'    => fn(array $f, string $i): array => $this->op('template.update', $f['template'], ['title' => 'X'], ['title' => 'Packing'], $i),
            'template.delete'    => fn(array $f, string $i): array => $this->op('template.delete', $f['template'], [], null, $i),
            'section.create'     => fn(array $f, string $i): array => $this->op('section.create', $id(), ['templateId' => $f['template'], 'title' => 'S', 'position' => 'b'], null, $i),
            'section.update'     => fn(array $f, string $i): array => $this->op('section.update', $f['section'], ['title' => 'X'], ['title' => 'Documents'], $i),
            'section.move'       => fn(array $f, string $i): array => $this->op('section.move', $f['section'], ['position' => 'b'], null, $i),
            'section.delete'     => fn(array $f, string $i): array => $this->op('section.delete', $f['section'], [], null, $i),
            'item.create'        => fn(array $f, string $i): array => $this->op('item.create', $id(), ['templateId' => $f['template'], 'text' => 'X', 'position' => 'b'], null, $i),
            'item.update'        => fn(array $f, string $i): array => $this->op('item.update', $f['items'][1], ['text' => 'X'], ['text' => 'Item 1'], $i),
            'item.move'          => fn(array $f, string $i): array => $this->op('item.move', $f['items'][1], ['position' => 'z'], null, $i),
            'item.delete'        => fn(array $f, string $i): array => $this->op('item.delete', $f['items'][1], [], null, $i),
            'run.start'          => fn(array $f, string $i): array => $this->op('run.start', $id(), ['templateId' => $f['template'], 'templateVersionAtStart' => $this->templateVersion($f['template']), 'items' => [['id' => $id(), 'sourceItemId' => $f['items'][0], 'text' => 'x', 'position' => 'a']]], null, $i),
            'run.update'         => fn(array $f, string $i): array => $this->op('run.update', $f['run'], ['title' => 'X'], ['title' => 'Packing'], $i),
            'run.complete'       => fn(array $f, string $i): array => $this->op('run.complete', $f['run'], [], ['status' => 'in_progress'], $i),
            'run.abandon'        => fn(array $f, string $i): array => $this->op('run.abandon', $f['run'], [], ['status' => 'in_progress'], $i),
            'run.reopen'         => fn(array $f, string $i): array => $this->op('run.reopen', $f['run'], [], ['status' => 'completed'], $i),
            'run.delete'         => fn(array $f, string $i): array => $this->op('run.delete', $f['run'], [], null, $i),
            'run_item.set_state' => fn(array $f, string $i): array => $this->op('run_item.set_state', $f['runItems'][0], ['state' => 'checked'], ['state' => 'unchecked'], $i),
            'run_item.create'    => fn(array $f, string $i): array => $this->op('run_item.create', $id(), ['runId' => $f['run'], 'text' => 'X', 'position' => 'y'], null, $i),
            'run_item.update'    => fn(array $f, string $i): array => $this->op('run_item.update', $f['adHoc'], ['text' => 'X'], ['text' => 'Ad hoc'], $i),
            'run_item.delete'    => fn(array $f, string $i): array => $this->op('run_item.delete', $f['adHoc'], [], null, $i),
        ];
    }
}
