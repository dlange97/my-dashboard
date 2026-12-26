<?php

declare(strict_types=1);

namespace App\Tests\Functional\Checklist;

use App\Checklist\SyncService;

/** POST /dashboard/checklists/sync: operations, compare-and-set, idempotency, validation, limits (SR-C6–C10, C14, C18, C20). */
final class ChecklistSyncTest extends ChecklistTestCase
{
    public function testTemplateCreateIsDeliveredBackAsRecords(): void
    {
        $fixture = $this->createTemplate(items: 3);
        $feed = $this->drain($this->token());

        $keys = self::keys($feed['changes']);
        self::assertContains('upsert:template:' . $fixture['template'], $keys);
        self::assertContains('upsert:section:' . $fixture['section'], $keys);
        foreach ($fixture['items'] as $item) {
            self::assertContains('upsert:item:' . $item, $keys);
        }
        $template = array_values(array_filter($feed['changes'], static fn(array $c): bool => $c['entityType'] === 'template'))[0];
        self::assertSame($fixture['template'], $template['rootId']);
        self::assertSame(3, $template['data']['itemCount']);
        self::assertSame(1, $template['data']['sectionCount']);
        self::assertSame('user-a', $template['data']['participants'][0]['userId']);
    }

    public function testCompareAndSetAppliesNoopsAndConflicts(): void
    {
        $fixture = $this->createTemplate();
        $token = $this->token();
        $item = $fixture['items'][0];

        $applied = $this->apply($token, $this->op('item.update', $item, ['text' => 'Passport'], ['text' => 'Item 0']));
        self::assertSame('applied', $applied['status']);

        // Same target: noop (two people did the same thing).
        self::assertSame('noop', $this->apply($token, $this->op('item.update', $item, ['text' => 'Passport'], ['text' => 'Item 0']))['status']);

        // Stale expected and another target: conflict with the current record and its author (UX A3).
        $conflict = $this->apply($this->token('user-a'), $this->op('item.update', $item, ['text' => 'ID card'], ['text' => 'Item 0']));
        self::assertSame('conflict', $conflict['status']);
        self::assertSame('Passport', $conflict['current']['data']['text']);
        self::assertSame('user-a', $conflict['current']['data']['updatedByUserId']);
        self::assertNotNull($conflict['current']['data']['updatedAt']);

        // Different fields merge.
        self::assertSame('applied', $this->apply($token, $this->op('item.update', $item, ['required' => false], ['required' => true]))['status']);
        $row = $this->db()->fetchAssociative('SELECT text, required FROM checklist_item WHERE id = ?', [$item]);
        self::assertSame(['text' => 'Passport', 'required' => 0], ['text' => $row['text'], 'required' => (int) $row['required']]);
    }

    public function testExpectedIsRequiredForUpdatesAndStatusOps(): void
    {
        $fixture = $this->createTemplate();
        $run = $this->startRun($fixture);
        $token = $this->token();

        foreach (
            [
            $this->op('item.update', $fixture['items'][0], ['text' => 'X']),
            $this->op('template.update', $fixture['template'], ['title' => 'X'], ['description' => null]),
            $this->op('run_item.set_state', $run['runItems'][0], ['state' => 'checked']),
            $this->op('run.complete', $run['run']),
            ] as $op
        ) {
            $result = $this->apply($token, $op);
            self::assertSame(['rejected', 'validation_failed'], [$result['status'], $result['code']], $op['type']);
            self::assertStringStartsWith('expected', $result['violations'][0]['propertyPath']);
        }
        self::assertSame('Item 0', $this->db()->fetchOne('SELECT text FROM checklist_item WHERE id = ?', [$fixture['items'][0]]));
    }

    public function testReplayReturnsTheStoredResultsAndAppliesNothingTwice(): void
    {
        $fixture = $this->createTemplate();
        $run = $this->startRun($fixture);
        $token = $this->token();
        $ops = [
            $this->op('run_item.set_state', $run['runItems'][0], ['state' => 'checked'], ['state' => 'unchecked']),
            $this->op('run_item.set_state', $run['runItems'][1], ['state' => 'skipped'], ['state' => 'checked']),
            $this->op('nope.type', self::id()),
        ];

        $first = $this->sync($token, $ops)['results'];
        $second = $this->sync($token, $ops)['results'];

        self::assertSame(array_column($first, 'status'), array_column($second, 'status'));
        self::assertSame(['applied', 'conflict', 'rejected'], array_column($first, 'status'));
        self::assertSame('unsupported_op', $second[2]['code']);
        self::assertSame(1, (int) $this->db()->fetchOne("SELECT COUNT(*) FROM checklist_run_event WHERE type = 'item_state_changed' AND op_id = ?", [$ops[0]['opId']]));
    }

    public function testTheSameOpIdWithOtherContentIsRejected(): void
    {
        $fixture = $this->createTemplate();
        $token = $this->token();
        $op = $this->op('item.update', $fixture['items'][0], ['text' => 'A'], ['text' => 'Item 0']);
        self::assertSame('applied', $this->apply($token, $op)['status']);

        $op['payload'] = ['text' => 'B'];
        $op['expected'] = ['text' => 'A'];
        $result = $this->apply($token, $op);
        self::assertSame(['rejected', 'op_id_reused'], [$result['status'], $result['code']]);
        self::assertSame('A', $this->db()->fetchOne('SELECT text FROM checklist_item WHERE id = ?', [$fixture['items'][0]]));
    }

    public function testReplayAfterLosingAccessCarriesNoContent(): void
    {
        $fixture = $this->createTemplate();
        self::assertSame(200, $this->share($fixture['template'], 'user-b')->getStatusCode());
        $tokenB = $this->token('user-b');
        $op = $this->op('item.update', $fixture['items'][0], ['text' => 'SECRET-SENTINEL'], ['text' => 'Wrong']);
        self::assertSame('conflict', $this->apply($tokenB, $op)['status']);

        self::assertSame(200, $this->unshare($fixture['template'], 'user-b')->getStatusCode());
        $replay = $this->apply($tokenB, $op);
        self::assertSame('conflict', $replay['status']);
        self::assertArrayNotHasKey('current', $replay);
    }

    public function testClientIdsAreInsertedOnlyAndCollisionsLookTheSame(): void
    {
        $own = $this->createTemplate('user-a');
        $foreign = $this->createTemplate('user-c');
        $otherInstance = $this->createTemplate('user-d', instance: self::INSTANCE_B);
        $token = $this->token();

        $bodies = [];
        foreach ([$own['template'], $foreign['template'], $otherInstance['template']] as $existing) {
            $result = $this->apply($token, $this->op('template.create', $existing, ['title' => 'Takeover']));
            unset($result['opId']);
            $bodies[] = $result;
        }
        self::assertSame([['status' => 'rejected', 'code' => 'conflict_id']], array_values(array_unique($bodies, SORT_REGULAR)));
        self::assertSame(0, (int) $this->db()->fetchOne("SELECT COUNT(*) FROM checklist_template WHERE title = 'Takeover'"));

        // Nested ids too: an item id of another instance.
        $result = $this->apply($token, $this->op('template.create', self::id(), [
            'title' => 'T', 'items' => [['id' => $otherInstance['items'][0], 'text' => 'x', 'position' => 'a']],
        ]));
        self::assertSame('conflict_id', $result['code']);
        self::assertSame(0, (int) $this->db()->fetchOne("SELECT COUNT(*) FROM checklist_template WHERE title = 'T'"));
    }

    public function testIdsMustBeLowerCaseUuidV7(): void
    {
        $token = $this->token();
        foreach (['0b9a5d3e-6c1f-4a2b-9d8e-7f6a5b4c3d2e', strtoupper(self::id())] as $bad) {
            $result = $this->apply($token, $this->op('template.create', $bad, ['title' => 'T']));
            self::assertSame(['rejected', 'validation_failed'], [$result['status'], $result['code']]);
            $nested = $this->apply($token, $this->op('template.create', self::id(), ['title' => 'T', 'sections' => [['id' => $bad, 'title' => 'S', 'position' => 'a']]]));
            self::assertSame('payload.sections[0].id', $nested['violations'][0]['propertyPath']);
        }
    }

    public function testServerFieldsAreNeverAccepted(): void
    {
        $fixture = $this->createTemplate();
        $run = $this->startRun($fixture);
        $token = $this->token();
        $cases = [
            $this->op('template.create', self::id(), ['title' => 'T', 'ownerUserId' => 'user-x']),
            $this->op('template.update', $fixture['template'], ['title' => 'T', 'version' => 99], ['title' => 'Packing']),
            $this->op('item.update', $fixture['items'][0], ['text' => 'T', 'updatedByUserId' => 'x'], ['text' => 'Item 0']),
            $this->op('item.create', self::id(), ['templateId' => $fixture['template'], 'text' => 'T', 'position' => 'b', 'instanceId' => self::INSTANCE_B]),
            $this->op('run_item.set_state', $run['runItems'][0], ['state' => 'checked', 'stateChangedAt' => '2020-01-01T00:00:00Z'], ['state' => 'unchecked']),
            $this->op('run.complete', $run['run'], ['completedByUserId' => 'x'], ['status' => 'in_progress']),
            $this->op('run.start', self::id(), ['templateId' => $fixture['template'], 'templateVersionAtStart' => 1, 'items' => [
                ['id' => self::id(), 'sourceItemId' => null, 'text' => 'x', 'position' => 'a', 'stateChangedByUserId' => 'x'],
            ]]),
        ];
        foreach ($cases as $op) {
            $result = $this->apply($token, $op);
            self::assertSame(['rejected', 'validation_failed'], [$result['status'], $result['code']], $op['type']);
        }
        $op = $this->op('template.update', $fixture['template'], ['title' => 'T'], ['title' => 'Packing']);
        $op['ownerUserId'] = 'user-x';
        self::assertSame('validation_failed', $this->apply($token, $op)['code']);
        self::assertSame('Packing', $this->db()->fetchOne('SELECT title FROM checklist_template WHERE id = ?', [$fixture['template']]));
        self::assertSame(0, (int) $this->db()->fetchOne("SELECT COUNT(*) FROM checklist_run_item WHERE state <> 'unchecked'"));
    }

    public function testTextRules(): void
    {
        $token = $this->token();
        $cases = [
            'payload.title' => [str_repeat('a', 201), "null\0byte", "bidi\u{202E}override", "line\nfeed", "\u{FFFD}", ''],
        ];
        foreach ($cases['payload.title'] as $title) {
            $result = $this->apply($token, $this->op('template.create', self::id(), ['title' => $title]));
            self::assertSame('validation_failed', $result['code'], json_encode($title));
            self::assertSame('payload.title', $result['violations'][0]['propertyPath']);
            self::assertSame(200, $result['violations'][0]['max']);
        }
        self::assertSame('applied', $this->apply($token, $this->op('template.create', self::id(), ['title' => str_repeat('ż', 200), 'description' => "two\nlines"]))['status']);

        // Invalid UTF-8 is substituted by the decoder and then rejected per operation, not as a broken batch.
        $raw = json_encode(['cursor' => null, 'ops' => [$this->op('template.create', self::id(), ['title' => 'PLACEHOLDER'])]], JSON_THROW_ON_ERROR);
        $this->client->request('POST', '/dashboard/checklists/sync', server: [
            'HTTP_AUTHORIZATION' => 'Bearer ' . $token, 'HTTP_X_INSTANCE_ID' => self::INSTANCE_A, 'CONTENT_TYPE' => 'application/json',
        ], content: str_replace('PLACEHOLDER', "bad\xC3\x28", $raw));
        self::assertSame(200, $this->client->getResponse()->getStatusCode());
        self::assertSame('validation_failed', $this->json($this->client->getResponse())['results'][0]['code']);
    }

    public function testBatchStructureLimits(): void
    {
        $token = $this->token();
        $ops = [];
        for ($i = 0; $i < 201; ++$i) {
            $ops[] = $this->op('template.create', self::id(), ['title' => 'T' . $i]);
        }
        $tooMany = $this->syncRaw($token, $ops);
        self::assertSame(422, $tooMany->getStatusCode());
        self::assertSame(SyncService::CODE_BATCH_TOO_LARGE, $this->json($tooMany)['code']);

        $fixture = $this->createTemplate();
        $starts = [];
        for ($i = 0; $i < 11; ++$i) {
            $starts[] = $this->op('run.start', self::id(), ['templateId' => $fixture['template'], 'templateVersionAtStart' => 1, 'items' => []]);
        }
        self::assertSame(422, $this->syncRaw($token, $starts)->getStatusCode());

        $dup = [$this->op('template.create', self::id(), ['title' => 'A']), $this->op('template.create', self::id(), ['title' => 'B'])];
        $dup[1]['seq'] = $dup[0]['seq'];
        self::assertSame(SyncService::CODE_BATCH_INVALID, $this->json($this->syncRaw($token, $dup))['code']);

        $deep = ['title' => 'x'];
        for ($i = 0; $i < 16; ++$i) {
            $deep = ['x' => $deep];
        }
        self::assertSame(422, $this->syncRaw($token, [$this->op('template.create', self::id(), $deep)])->getStatusCode());
        self::assertSame(0, (int) $this->db()->fetchOne("SELECT COUNT(*) FROM checklist_template WHERE title IN ('A', 'B', 'T0')"));
    }

    public function testRunStartBuildsTheServerSnapshotWhenTheVersionMatches(): void
    {
        $fixture = $this->createTemplate(items: 2);
        $run = self::id();
        $mine = self::id();
        $result = $this->apply($this->token(), $this->op('run.start', $run, [
            'templateId' => $fixture['template'], 'templateVersionAtStart' => $this->templateVersion($fixture['template']),
            'items' => [
                ['id' => $mine, 'sourceItemId' => $fixture['items'][0], 'text' => 'INJECTED', 'position' => 'z'],
                ['id' => self::id(), 'sourceItemId' => null, 'text' => 'EXTRA', 'position' => 'y'],
            ],
        ]));
        self::assertSame('applied', $result['status']);
        $rows = array_column($this->db()->fetchAllAssociative('SELECT id, source_item_id, text FROM checklist_run_item WHERE run_id = ?', [$run]), null, 'source_item_id');
        self::assertCount(2, $rows);
        self::assertSame([$mine, 'Item 0'], [$rows[$fixture['items'][0]]['id'], $rows[$fixture['items'][0]]['text']]);
        self::assertSame('Item 1', $rows[$fixture['items'][1]]['text']);
        self::assertSame('server', $this->db()->fetchOne('SELECT snapshot_source FROM checklist_run WHERE id = ?', [$run]));
    }

    public function testRunStartValidatesAClientSnapshot(): void
    {
        $fixture = $this->createTemplate(items: 1);
        $other = $this->createTemplate(items: 1);
        $token = $this->token();
        // A client snapshot needs a version the client saw that is older than the current one (C-SEC-L3: never newer).
        self::assertSame('applied', $this->apply($token, $this->op('template.update', $fixture['template'], ['title' => 'Renamed'], ['title' => 'Packing']))['status']);
        $seen = $this->templateVersion($fixture['template']) - 1;
        $start = fn(array $items): array => $this->apply($token, $this->op('run.start', self::id(), ['templateId' => $fixture['template'], 'templateVersionAtStart' => $seen, 'items' => $items]));

        self::assertSame('not_found', $start([['id' => self::id(), 'sourceItemId' => $other['items'][0], 'text' => 'x', 'position' => 'a']])['code']);
        self::assertSame('validation_failed', $start([['id' => self::id(), 'sourceItemId' => null, 'text' => 'x', 'position' => 'a', 'state' => 'checked']])['code']);
        $tooMany = [];
        for ($i = 0; $i < 501; ++$i) {
            $tooMany[] = ['id' => self::id(), 'sourceItemId' => null, 'text' => 'x', 'position' => 'a'];
        }
        $limit = $start($tooMany);
        self::assertSame(['limit_exceeded', 'items'], [$limit['code'], $limit['limit']]);

        $ok = $start([['id' => self::id(), 'sourceItemId' => $fixture['items'][0], 'text' => 'My copy', 'position' => 'a', 'state' => 'unchecked']]);
        self::assertSame('applied', $ok['status']);
        self::assertSame(1, (int) $this->db()->fetchOne("SELECT COUNT(*) FROM checklist_run WHERE snapshot_source = 'client'"));
        self::assertSame(0, (int) $this->db()->fetchOne("SELECT COUNT(*) FROM checklist_run_item WHERE text = 'x'"));
    }

    public function testViewMayTickButNotEdit(): void
    {
        $fixture = $this->createTemplate();
        $run = $this->startRun($fixture);
        $view = $this->token('user-a', ['checklists.view']);

        self::assertSame('forbidden', $this->apply($view, $this->op('item.update', $fixture['items'][0], ['text' => 'X'], ['text' => 'Item 0']))['code']);
        self::assertSame('forbidden', $this->apply($view, $this->op('run.start', self::id(), ['templateId' => $fixture['template'], 'templateVersionAtStart' => 1, 'items' => []]))['code']);
        self::assertSame('applied', $this->apply($view, $this->op('run_item.set_state', $run['runItems'][0], ['state' => 'checked'], ['state' => 'unchecked']))['status']);
        self::assertSame('applied', $this->apply($view, $this->op('run.complete', $run['run'], [], ['status' => 'in_progress']))['status']);

        $completed = $this->db()->fetchAssociative('SELECT status, missing_required_count, completed_by_user_id FROM checklist_run WHERE id = ?', [$run['run']]);
        self::assertSame(['completed', 0, 'user-a'], [$completed['status'], (int) $completed['missing_required_count'], $completed['completed_by_user_id']]);
        self::assertSame('run_not_in_progress', $this->apply($view, $this->op('run_item.set_state', $run['runItems'][1], ['state' => 'checked'], ['state' => 'unchecked']))['code']);
        self::assertSame('forbidden', $this->apply($view, $this->op('run.reopen', $run['run'], [], ['status' => 'completed']))['code']);
        self::assertSame('applied', $this->apply($this->token(), $this->op('run.reopen', $run['run'], [], ['status' => 'completed']))['status']);
    }

    public function testDependentOperationsFailWithTheirParent(): void
    {
        $token = $this->token();
        $template = self::id();
        $item = self::id();
        $results = $this->sync($token, [
            $this->op('template.create', $template, ['title' => str_repeat('x', 300), 'items' => [['id' => $item, 'text' => 'a', 'position' => 'a']]]),
            $this->op('item.update', $item, ['text' => 'b'], ['text' => 'a']),
            $this->op('section.create', self::id(), ['templateId' => $template, 'title' => 'S', 'position' => 'a']),
        ])['results'];
        self::assertSame(['validation_failed', 'dependency_failed', 'dependency_failed'], array_column($results, 'code'));
    }

    public function testOperationsAreAppliedInSeqOrderAndClientTimeIsIgnored(): void
    {
        $fixture = $this->createTemplate();
        $run = $this->startRun($fixture);
        $earlier = $this->op('run_item.set_state', $run['runItems'][0], ['state' => 'checked'], ['state' => 'unchecked']);
        $later = $this->op('run_item.set_state', $run['runItems'][0], ['state' => 'skipped'], ['state' => 'checked']);
        $later['clientAt'] = '2020-01-01T00:00:00Z';
        $earlier['clientAt'] = '2027-01-01T00:00:00+02:00';

        $results = $this->sync($this->token(), [$later, $earlier])['results'];
        self::assertSame([$earlier['opId'], $later['opId']], array_column($results, 'opId'));
        self::assertSame(['applied', 'applied'], array_column($results, 'status'));
        $event = $this->db()->fetchAssociative("SELECT server_at, client_at FROM checklist_run_event WHERE op_id = ?", [$later['opId']]);
        self::assertSame('2020-01-01 00:00:00', $event['client_at']);
        self::assertGreaterThan('2026-01-01', $event['server_at']);
    }

    public function testOperationsOverTheTimeBudgetAreDeferred(): void
    {
        static::getContainer()->get(SyncService::class)->setTimeBudget(-1.0);
        $op = $this->op('template.create', self::id(), ['title' => 'Later']);
        $response = $this->sync($this->token(), [$op]);

        self::assertSame([], $response['results']);
        self::assertSame([$op['opId']], $response['deferred']);
        self::assertSame(0, (int) $this->db()->fetchOne("SELECT COUNT(*) FROM checklist_sync_op WHERE op_id = ?", [$op['opId']]));
    }

    public function testRunLimits(): void
    {
        $fixture = $this->createTemplate(items: 1);
        $token = $this->token();
        for ($i = 0; $i < 20; ++$i) {
            $this->startRun($fixture);
        }
        $result = $this->apply($token, $this->op('run.start', self::id(), ['templateId' => $fixture['template'], 'templateVersionAtStart' => $this->templateVersion($fixture['template']), 'items' => []]));
        self::assertSame(['limit_exceeded', 'activeRuns'], [$result['code'], $result['limit']]);

        $run = $this->db()->fetchOne('SELECT id FROM checklist_run LIMIT 1');
        $this->db()->executeStatement("UPDATE checklist_run SET status = 'completed'");
        $this->db()->executeStatement(
            "INSERT INTO checklist_run_item (id, instance_id, run_id, text, required, position, ad_hoc, state, version, updated_at, updated_by_user_id)
             SELECT UUID(), instance_id, run_id, 'x', 0, 'b', 1, 'unchecked', 1, NOW(), 'user-a' FROM checklist_run_item WHERE run_id = ? LIMIT 1",
            [$run],
        );
        $this->db()->executeStatement("UPDATE checklist_run SET status = 'in_progress' WHERE id = ?", [$run]);
        for ($i = 0; $i < 99; ++$i) {
            $this->db()->executeStatement(
                "INSERT INTO checklist_run_item (id, instance_id, run_id, text, required, position, ad_hoc, state, version, updated_at, updated_by_user_id) VALUES (UUID(), ?, ?, 'x', 0, 'b', 1, 'unchecked', 1, NOW(), 'user-a')",
                [self::INSTANCE_A, $run],
            );
        }
        $adHoc = $this->apply($token, $this->op('run_item.create', self::id(), ['runId' => $run, 'text' => 'one more', 'position' => 'c']));
        self::assertSame(['limit_exceeded', 'adHoc'], [$adHoc['code'], $adHoc['limit']]);
    }

    public function testTemplateEditsOfAFixedItemAreNotAdHoc(): void
    {
        $fixture = $this->createTemplate();
        $run = $this->startRun($fixture);
        $token = $this->token();
        self::assertSame('not_ad_hoc', $this->apply($token, $this->op('run_item.update', $run['runItems'][0], ['text' => 'x'], ['text' => 'Item 0']))['code']);
        self::assertSame('not_ad_hoc', $this->apply($token, $this->op('run_item.delete', $run['runItems'][0]))['code']);

        $adHoc = self::id();
        self::assertSame('applied', $this->apply($token, $this->op('run_item.create', $adHoc, ['runId' => $run['run'], 'sectionId' => $fixture['section'], 'text' => 'Charger', 'position' => 'c']))['status']);
        self::assertSame('Documents', $this->db()->fetchOne('SELECT section_title FROM checklist_run_item WHERE id = ?', [$adHoc]));
        self::assertSame('applied', $this->apply($token, $this->op('run_item.update', $adHoc, ['note' => "with\ncable"], ['note' => null]))['status']);
        self::assertSame('applied', $this->apply($token, $this->op('run_item.delete', $adHoc))['status']);
        self::assertSame('deleted', $this->apply($token, $this->op('run_item.update', $adHoc, ['text' => 'y'], ['text' => 'Charger']))['code']);
    }

    public function testStructureOperations(): void
    {
        $fixture = $this->createTemplate(items: 2);
        $token = $this->token();
        $section = self::id();
        self::assertSame('applied', $this->apply($token, $this->op('section.create', $section, ['templateId' => $fixture['template'], 'title' => 'Clothes', 'position' => 'b']))['status']);
        self::assertSame('applied', $this->apply($token, $this->op('section.update', $section, ['title' => 'Wear'], ['title' => 'Clothes']))['status']);
        self::assertSame('applied', $this->apply($token, $this->op('section.move', $section, ['position' => 'A']))['status']);
        self::assertSame('applied', $this->apply($token, $this->op('item.move', $fixture['items'][1], ['position' => 'z', 'sectionId' => $section]))['status']);
        self::assertSame('not_found', $this->apply($token, $this->op('item.move', $fixture['items'][1], ['position' => 'z', 'sectionId' => $this->createTemplate()['section']]))['code']);
        self::assertSame('applied', $this->apply($token, $this->op('section.delete', $section))['status']);
        self::assertSame(1, (int) $this->db()->fetchOne('SELECT COUNT(*) FROM checklist_item WHERE template_id = ?', [$fixture['template']]));
        self::assertSame('deleted', $this->apply($token, $this->op('item.update', $fixture['items'][1], ['text' => 'x'], ['text' => 'Item 1']))['code']);
        self::assertSame('applied', $this->apply($token, $this->op('item.delete', $fixture['items'][0]))['status']);
        self::assertSame('applied', $this->apply($token, $this->op('template.update', $fixture['template'], ['description' => 'Summer'], ['description' => null]))['status']);
        self::assertSame('applied', $this->apply($token, $this->op('template.delete', $fixture['template']))['status']);
        self::assertSame('noop', $this->apply($token, $this->op('template.delete', $fixture['template']))['status']);
        self::assertSame('deleted', $this->apply($token, $this->op('template.update', $fixture['template'], ['title' => 'x'], ['title' => 'Packing']))['code']);
    }

    public function testOldClientsAreToldToUpdate(): void
    {
        $policy = new \MyDashboard\Shared\ClientVersion\ClientVersionPolicy('2.0.0');
        static::getContainer()->set(\MyDashboard\Shared\ClientVersion\ClientVersionPolicy::class, $policy);
        $response = $this->syncRaw($this->token(), [], null, self::INSTANCE_A, '1.9.9');

        self::assertSame(426, $response->getStatusCode());
        self::assertSame(['client_outdated', '2.0.0'], [$this->json($response)['code'], $this->json($response)['minClientVersion']]);
    }
}
