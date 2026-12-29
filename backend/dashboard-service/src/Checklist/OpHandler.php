<?php

declare(strict_types=1);

namespace App\Checklist;

use Doctrine\DBAL\Exception\UniqueConstraintViolationException;
use Symfony\Component\Uid\Uuid;

/**
 * Applies one sync operation inside the caller's transaction (C0 4.3). Access comes from the parent chain in the
 * database (SR-C2), rows are locked FOR UPDATE in the order parent → child, compare-and-set uses `expected`
 * (SR-C18), server fields are set here only (SR-C9). Anything not applied throws OpRejection.
 */
final class OpHandler
{
    public const MAX_TEMPLATES_PER_USER = 500;
    public const MAX_SECTIONS = 30;
    public const MAX_ITEMS = 500;
    public const MAX_ACTIVE_RUNS = 20;
    public const MAX_RUN_HISTORY = 1000;
    public const MAX_DAILY_STARTS = 200;
    public const MAX_AD_HOC = 100;
    public const MAX_RUN_ITEMS = 600;
    /**
     * C-SEC-03/N3: events of one participant on a run ("who ticked what"), so one participant cannot block the others,
     * and a ceiling for the whole run (bounded table growth whatever the number of participants). Past either quota
     * only the start and a completion or abandonment still record one.
     */
    public const MAX_RUN_EVENTS_PER_USER = 5000;
    public const MAX_RUN_EVENTS = 50000;

    private const RUN_STATUS_TARGET = [
        'run.complete' => 'completed',
        'run.abandon'  => 'abandoned',
        'run.reopen'   => 'in_progress',
    ];

    public function __construct(private readonly ChecklistStore $store)
    {
    }

    public function handle(OpContext $c): OpOutcome
    {
        return match ($c->type) {
            ChecklistOpType::TemplateCreate => $this->templateCreate($c),
            ChecklistOpType::TemplateUpdate => $this->templateUpdate($c),
            ChecklistOpType::TemplateDelete => $this->templateDelete($c),
            ChecklistOpType::SectionCreate => $this->sectionCreate($c),
            ChecklistOpType::SectionUpdate => $this->sectionUpdate($c),
            ChecklistOpType::SectionMove => $this->sectionMove($c),
            ChecklistOpType::SectionDelete => $this->sectionDelete($c),
            ChecklistOpType::ItemCreate => $this->itemCreate($c),
            ChecklistOpType::ItemUpdate => $this->itemUpdate($c),
            ChecklistOpType::ItemMove => $this->itemMove($c),
            ChecklistOpType::ItemDelete => $this->itemDelete($c),
            ChecklistOpType::RunStart => $this->runStart($c),
            ChecklistOpType::RunUpdate => $this->runUpdate($c),
            ChecklistOpType::RunComplete, ChecklistOpType::RunAbandon, ChecklistOpType::RunReopen => $this->runStatus($c),
            ChecklistOpType::RunDelete => $this->runDelete($c),
            ChecklistOpType::RunItemSetState => $this->runItemSetState($c),
            ChecklistOpType::RunItemCreate => $this->runItemCreate($c),
            ChecklistOpType::RunItemUpdate => $this->runItemUpdate($c),
            ChecklistOpType::RunItemDelete => $this->runItemDelete($c),
        };
    }

    /**
     * Ids referenced by the payload (dependency tracking of failed creates).
     *
     * @return list<string>
     */
    public static function references(OpContext $c): array
    {
        $refs = [$c->entityId];
        foreach (['templateId', 'sectionId', 'runId'] as $key) {
            if (is_string($c->payload[$key] ?? null)) {
                $refs[] = $c->payload[$key];
            }
        }

        return $refs;
    }

    // ── Templates ────────────────────────────────────────────────────

    private function templateCreate(OpContext $c): OpOutcome
    {
        $p = $c->payload;
        ChecklistInput::allowOnly($p, ['title', 'description', 'sections', 'items'], 'payload');
        $this->noExpected($c);
        $title = ChecklistInput::text($p['title'] ?? null, 'payload.title', 1, 200);
        $description = ChecklistInput::optionalText($p['description'] ?? null, 'payload.description', 2000, true);
        $sections = ChecklistInput::list($p['sections'] ?? null, 'payload.sections', self::MAX_SECTIONS);
        $items = ChecklistInput::list($p['items'] ?? null, 'payload.items', self::MAX_ITEMS);
        if (count($sections) > self::MAX_SECTIONS) {
            throw OpRejection::limit('sections');
        }
        if (count($items) > self::MAX_ITEMS) {
            throw OpRejection::limit('items');
        }

        $sectionRows = [];
        $ids = [$c->entityId => true];
        foreach ($sections as $i => $section) {
            $path = 'payload.sections[' . $i . ']';
            $section = ChecklistInput::object($section, $path);
            ChecklistInput::allowOnly($section, ['id', 'title', 'position'], $path);
            $id = ChecklistInput::uuidV7($section['id'] ?? null, $path . '.id');
            if (isset($ids[$id])) {
                throw OpRejection::invalid($path . '.id', 'Duplicate id.');
            }
            $ids[$id] = true;
            $sectionRows[] = [
                'id'       => $id,
                'title'    => ChecklistInput::text($section['title'] ?? null, $path . '.title', 1, 100),
                'position' => ChecklistInput::position($section['position'] ?? null, $path . '.position'),
            ];
        }
        $sectionIds = array_column($sectionRows, 'id');
        $itemRows = [];
        foreach ($items as $i => $item) {
            $path = 'payload.items[' . $i . ']';
            $item = ChecklistInput::object($item, $path);
            $row = $this->itemFields($item, $path, true);
            if (isset($ids[$row['id']])) {
                throw OpRejection::invalid($path . '.id', 'Duplicate id.');
            }
            $ids[$row['id']] = true;
            if ($row['sectionId'] !== null && !in_array($row['sectionId'], $sectionIds, true)) {
                throw new OpRejection(OpRejection::NOT_FOUND);
            }
            $itemRows[] = $row;
        }

        $owned = $this->store->count('SELECT COUNT(*) FROM checklist_template WHERE instance_id = ? AND owner_user_id = ?', [$c->instanceId, $c->userId]);
        if ($owned >= self::MAX_TEMPLATES_PER_USER) {
            throw OpRejection::limit('templates');
        }

        $now = ChecklistStore::format($c->now);
        $this->insert('checklist_template', [
            'id' => $c->entityId, 'instance_id' => $c->instanceId, 'owner_user_id' => $c->userId, 'title' => $title,
            'description' => $description, 'version' => 1, 'created_at' => $now, 'updated_at' => $now,
            'updated_by_user_id' => $c->userId,
        ]);
        foreach ($sectionRows as $row) {
            $this->insert('checklist_section', [
                'id' => $row['id'], 'instance_id' => $c->instanceId, 'template_id' => $c->entityId, 'title' => $row['title'],
                'position' => $row['position'], 'version' => 1, 'updated_at' => $now, 'updated_by_user_id' => $c->userId,
            ]);
        }
        foreach ($itemRows as $row) {
            $this->insertItem($c, $c->entityId, $row, $now);
        }

        return new OpOutcome(OpOutcome::APPLIED, [
            ['kind' => ChangeLog::KIND_EXPAND, 'entityType' => 'template', 'entityId' => $c->entityId, 'templateId' => $c->entityId],
        ], array_keys($ids));
    }

    private function templateUpdate(OpContext $c): OpOutcome
    {
        $p = $c->payload;
        ChecklistInput::allowOnly($p, ['title', 'description'], 'payload');
        $target = [];
        if (array_key_exists('title', $p)) {
            $target['title'] = ChecklistInput::text($p['title'], 'payload.title', 1, 200);
        }
        if (array_key_exists('description', $p)) {
            $target['description'] = ChecklistInput::optionalText($p['description'], 'payload.description', 2000, true);
        }
        $expected = $this->expected($c, $target, [
            'title'       => static fn(mixed $v): string => ChecklistInput::text($v, 'expected.title', 1, 200),
            'description' => static fn(mixed $v): ?string => ChecklistInput::optionalText($v, 'expected.description', 2000, true),
        ]);

        $template = $this->lockTemplate($c, $c->entityId);
        $decision = self::compare(['title' => $template['title'], 'description' => $template['description']], $target, $expected);
        if ($decision !== OpOutcome::APPLIED) {
            return new OpOutcome($decision);
        }
        $this->update('checklist_template', $c, $c->entityId, $target);

        return new OpOutcome(OpOutcome::APPLIED, [self::upsert('template', $c->entityId, $c->entityId)]);
    }

    private function templateDelete(OpContext $c): OpOutcome
    {
        $this->emptyPayload($c);
        $template = $this->lockTemplate($c, $c->entityId, ownerOnly: true, allowTrashed: true);
        if ($template['deleted_at'] !== null) {
            return new OpOutcome(OpOutcome::NOOP);
        }
        $now = ChecklistStore::format($c->now);
        $this->store->connection()->executeStatement(
            'UPDATE checklist_template SET deleted_at = ?, deleted_by_user_id = ?, version = version + 1, updated_at = ?, updated_by_user_id = ? WHERE instance_id = ? AND id = ?',
            [$now, $c->userId, $now, $c->userId, $c->instanceId, $c->entityId],
        );

        // C0 2.5: content leaves the devices, the runs stay (snapshot).
        return new OpOutcome(OpOutcome::APPLIED, [
            ['kind' => ChangeLog::KIND_COLLAPSE, 'entityType' => 'template', 'entityId' => $c->entityId, 'templateId' => $c->entityId],
        ]);
    }

    // ── Sections ─────────────────────────────────────────────────────

    private function sectionCreate(OpContext $c): OpOutcome
    {
        $p = $c->payload;
        ChecklistInput::allowOnly($p, ['templateId', 'title', 'position'], 'payload');
        $this->noExpected($c);
        $templateId = ChecklistInput::uuidV7($p['templateId'] ?? null, 'payload.templateId');
        $title = ChecklistInput::text($p['title'] ?? null, 'payload.title', 1, 100);
        $position = ChecklistInput::position($p['position'] ?? null, 'payload.position');

        $this->lockTemplate($c, $templateId);
        if ($this->store->count('SELECT COUNT(*) FROM checklist_section WHERE instance_id = ? AND template_id = ?', [$c->instanceId, $templateId]) >= self::MAX_SECTIONS) {
            throw OpRejection::limit('sections');
        }
        $now = ChecklistStore::format($c->now);
        $this->insert('checklist_section', [
            'id' => $c->entityId, 'instance_id' => $c->instanceId, 'template_id' => $templateId, 'title' => $title,
            'position' => $position, 'version' => 1, 'updated_at' => $now, 'updated_by_user_id' => $c->userId,
        ]);
        $this->touchTemplate($c, $templateId);

        return new OpOutcome(OpOutcome::APPLIED, [
            self::upsert('section', $c->entityId, $templateId),
            self::upsert('template', $templateId, $templateId),
        ], [$c->entityId]);
    }

    private function sectionUpdate(OpContext $c): OpOutcome
    {
        ChecklistInput::allowOnly($c->payload, ['title'], 'payload');
        $target = ['title' => ChecklistInput::text($c->payload['title'] ?? null, 'payload.title', 1, 100)];
        $expected = $this->expected($c, $target, ['title' => static fn(mixed $v): string => ChecklistInput::text($v, 'expected.title', 1, 100)]);
        [, $section] = $this->lockTemplateChild($c, 'section');

        return $this->applyTemplateChild($c, 'section', $section, $target, $expected);
    }

    private function sectionMove(OpContext $c): OpOutcome
    {
        ChecklistInput::allowOnly($c->payload, ['position'], 'payload');
        $this->noExpected($c);
        $target = ['position' => ChecklistInput::position($c->payload['position'] ?? null, 'payload.position')];
        [, $section] = $this->lockTemplateChild($c, 'section');

        return $this->applyTemplateChild($c, 'section', $section, $target, ['position' => $section['position']]);
    }

    private function sectionDelete(OpContext $c): OpOutcome
    {
        $this->emptyPayload($c);
        [$template, $section] = $this->lockTemplateChild($c, 'section');
        $templateId = (string) $template['id'];
        $itemIds = $this->store->connection()->fetchFirstColumn(
            'SELECT id FROM checklist_item WHERE instance_id = ? AND template_id = ? AND section_id = ? ORDER BY id FOR UPDATE',
            [$c->instanceId, $templateId, $section['id']],
        );
        $changes = [];
        foreach ($itemIds as $itemId) {
            $changes[] = ['kind' => ChangeLog::KIND_DELETE, 'entityType' => 'item', 'entityId' => (string) $itemId, 'templateId' => $templateId];
        }
        // C0 2.5: deleting a section deletes its items (the client moves them first when the user chooses so).
        $this->store->connection()->executeStatement(
            'DELETE FROM checklist_item WHERE instance_id = ? AND template_id = ? AND section_id = ?',
            [$c->instanceId, $templateId, $section['id']],
        );
        $this->store->connection()->executeStatement('DELETE FROM checklist_section WHERE instance_id = ? AND id = ?', [$c->instanceId, $section['id']]);
        $this->touchTemplate($c, $templateId);
        $changes[] = ['kind' => ChangeLog::KIND_DELETE, 'entityType' => 'section', 'entityId' => $c->entityId, 'templateId' => $templateId];
        $changes[] = self::upsert('template', $templateId, $templateId);

        return new OpOutcome(OpOutcome::APPLIED, $changes);
    }

    // ── Items ────────────────────────────────────────────────────────

    private function itemCreate(OpContext $c): OpOutcome
    {
        $p = $c->payload;
        ChecklistInput::allowOnly($p, ['templateId', 'sectionId', 'text', 'note', 'required', 'position'], 'payload');
        $this->noExpected($c);
        $templateId = ChecklistInput::uuidV7($p['templateId'] ?? null, 'payload.templateId');
        $row = $this->itemFields(['id' => $c->entityId] + array_diff_key($p, ['templateId' => true]), 'payload', false);

        $this->lockTemplate($c, $templateId);
        $this->assertSectionOf($c, $row['sectionId'], $templateId);
        if ($this->store->count('SELECT COUNT(*) FROM checklist_item WHERE instance_id = ? AND template_id = ?', [$c->instanceId, $templateId]) >= self::MAX_ITEMS) {
            throw OpRejection::limit('items');
        }
        $this->insertItem($c, $templateId, $row, ChecklistStore::format($c->now));
        $this->touchTemplate($c, $templateId);

        return new OpOutcome(OpOutcome::APPLIED, [
            self::upsert('item', $c->entityId, $templateId),
            self::upsert('template', $templateId, $templateId),
        ], [$c->entityId]);
    }

    private function itemUpdate(OpContext $c): OpOutcome
    {
        $p = $c->payload;
        ChecklistInput::allowOnly($p, ['text', 'note', 'required'], 'payload');
        $target = self::textFields($p, 'payload');
        $expected = $this->expected($c, $target, self::textFieldParsers());
        [, $item] = $this->lockTemplateChild($c, 'item');

        return $this->applyTemplateChild($c, 'item', $item, $target, $expected);
    }

    private function itemMove(OpContext $c): OpOutcome
    {
        $p = $c->payload;
        ChecklistInput::allowOnly($p, ['position', 'sectionId'], 'payload');
        $this->noExpected($c);
        $target = ['position' => ChecklistInput::position($p['position'] ?? null, 'payload.position')];
        if (array_key_exists('sectionId', $p)) {
            $target['section_id'] = ChecklistInput::nullableUuidV7($p['sectionId'], 'payload.sectionId');
        }
        [$template, $item] = $this->lockTemplateChild($c, 'item');
        if (array_key_exists('section_id', $target)) {
            $this->assertSectionOf($c, $target['section_id'], (string) $template['id']);
        }
        $current = array_intersect_key($item, $target);

        return $this->applyTemplateChild($c, 'item', $item, $target, $current);
    }

    private function itemDelete(OpContext $c): OpOutcome
    {
        $this->emptyPayload($c);
        [$template] = $this->lockTemplateChild($c, 'item');
        $templateId = (string) $template['id'];
        $this->store->connection()->executeStatement('DELETE FROM checklist_item WHERE instance_id = ? AND id = ?', [$c->instanceId, $c->entityId]);
        $this->touchTemplate($c, $templateId);

        return new OpOutcome(OpOutcome::APPLIED, [
            ['kind' => ChangeLog::KIND_DELETE, 'entityType' => 'item', 'entityId' => $c->entityId, 'templateId' => $templateId],
            self::upsert('template', $templateId, $templateId),
        ]);
    }

    // ── Runs ─────────────────────────────────────────────────────────

    /** SR-C8: a snapshot of the server's template when the client saw the current version, else the validated client snapshot. */
    private function runStart(OpContext $c): OpOutcome
    {
        $p = $c->payload;
        ChecklistInput::allowOnly($p, ['templateId', 'templateVersionAtStart', 'title', 'items'], 'payload');
        $this->noExpected($c);
        $templateId = ChecklistInput::uuidV7($p['templateId'] ?? null, 'payload.templateId');
        $version = $p['templateVersionAtStart'] ?? null;
        if (!is_int($version) || $version < 1) {
            throw OpRejection::invalid('payload.templateVersionAtStart', 'Must be a positive integer.');
        }
        $title = array_key_exists('title', $p) && $p['title'] !== null ? ChecklistInput::text($p['title'], 'payload.title', 1, 200) : null;
        $clientItems = ChecklistInput::list($p['items'] ?? null, 'payload.items', self::MAX_ITEMS);
        if (count($clientItems) > self::MAX_ITEMS) {
            throw OpRejection::limit('items');
        }
        $parsed = [];
        $ids = [$c->entityId => true];
        foreach ($clientItems as $i => $item) {
            $path = 'payload.items[' . $i . ']';
            $item = ChecklistInput::object($item, $path);
            ChecklistInput::allowOnly($item, ['id', 'sourceItemId', 'sectionId', 'sectionTitle', 'text', 'note', 'required', 'position', 'state'], $path);
            if (array_key_exists('state', $item) && $item['state'] !== 'unchecked') {
                throw OpRejection::invalid($path . '.state', 'A new run starts with every item unchecked.');
            }
            $id = ChecklistInput::uuidV7($item['id'] ?? null, $path . '.id');
            if (isset($ids[$id])) {
                throw OpRejection::invalid($path . '.id', 'Duplicate id.');
            }
            $ids[$id] = true;
            $parsed[] = ['path' => $path, 'id' => $id, 'raw' => $item, 'sourceItemId' => ChecklistInput::nullableUuidV7($item['sourceItemId'] ?? null, $path . '.sourceItemId')];
        }

        $template = $this->lockTemplate($c, $templateId);
        $this->assertRunQuotas($c, $templateId);

        if ($version > (int) $template['version']) {
            // C-SEC-L3: a version the server never had has no legitimate source.
            throw OpRejection::invalid('payload.templateVersionAtStart', 'Newer than the template.', (int) $template['version'], 1);
        }
        $source = (int) $template['version'] === $version ? 'server' : 'client';
        $rows = $source === 'server' ? $this->serverSnapshot($c, $templateId, $parsed) : $this->clientSnapshot($c, $templateId, $parsed);
        if ($rows === []) {
            throw OpRejection::invalid('payload.items', 'A run needs at least one item.', self::MAX_ITEMS, 1);
        }

        $now = ChecklistStore::format($c->now);
        $this->insert('checklist_run', [
            'id' => $c->entityId, 'instance_id' => $c->instanceId, 'template_id' => $templateId,
            'template_owner_user_id' => $template['owner_user_id'], 'template_title' => $template['title'],
            // C-SEC-L3: a client snapshot keeps the version the client saw, so the UI can say "the template changed since".
            'template_version_at_start' => $version, 'title' => $title ?? $template['title'],
            'status' => 'in_progress', 'started_by_user_id' => $c->userId, 'started_at' => $now,
            'client_started_at' => $c->clientAt === null ? null : ChecklistStore::format($c->clientAt),
            'snapshot_source' => $source, 'version' => 1, 'updated_at' => $now, 'updated_by_user_id' => $c->userId,
        ]);
        foreach ($rows as $row) {
            $this->insert('checklist_run_item', $row + [
                'instance_id' => $c->instanceId, 'run_id' => $c->entityId, 'ad_hoc' => 0, 'state' => 'unchecked',
                'version' => 1, 'updated_at' => $now, 'updated_by_user_id' => $c->userId,
            ]);
        }
        $this->event($c, $c->entityId, ChecklistRunEventType::STARTED, null, null, $source);

        return new OpOutcome(OpOutcome::APPLIED, [
            ['kind' => ChangeLog::KIND_EXPAND, 'entityType' => 'run', 'entityId' => $c->entityId, 'templateId' => $templateId, 'runId' => $c->entityId],
            self::upsert('template', $templateId, $templateId),
        ], array_merge(array_keys($ids), array_column($rows, 'id')));
    }

    /**
     * @param list<array{path: string, id: string, raw: array<string, mixed>, sourceItemId: ?string}> $parsed
     * @return list<array<string, mixed>>
     */
    private function serverSnapshot(OpContext $c, string $templateId, array $parsed): array
    {
        $clientIdBySource = [];
        foreach ($parsed as $item) {
            if ($item['sourceItemId'] !== null) {
                $clientIdBySource[$item['sourceItemId']] ??= $item['id'];
            }
        }
        $sections = [];
        foreach ($this->store->sections($c->instanceId, $templateId) as $index => $section) {
            $sections[(string) $section['id']] = ['title' => (string) $section['title'], 'order' => $index + 1];
        }
        $items = $this->store->items($c->instanceId, $templateId);
        // Default section first, then the sections in their order; items by position inside a section.
        $sectionOrder = static fn(array $item): int => $item['section_id'] === null ? 0 : ($sections[$item['section_id']]['order'] ?? 0);
        usort($items, static fn(array $a, array $b): int => [$sectionOrder($a), $a['position'], $a['id']] <=> [$sectionOrder($b), $b['position'], $b['id']]);

        $rows = [];
        foreach ($items as $index => $item) {
            $sectionId = $item['section_id'] === null || !isset($sections[$item['section_id']]) ? null : (string) $item['section_id'];
            $rows[] = [
                'id'             => $clientIdBySource[$item['id']] ?? Uuid::v7()->toRfc4122(),
                'source_item_id' => (string) $item['id'],
                'section_id'     => $sectionId,
                'section_title'  => $sectionId === null ? null : $sections[$sectionId]['title'],
                'text'           => (string) $item['text'],
                'note'           => $item['note'],
                'required'       => (int) $item['required'],
                'position'       => str_pad(base_convert((string) ($index + 1), 10, 36), 4, '0', STR_PAD_LEFT),
            ];
        }

        return $rows;
    }

    /**
     * @param list<array{path: string, id: string, raw: array<string, mixed>, sourceItemId: ?string}> $parsed
     * @return list<array<string, mixed>>
     */
    private function clientSnapshot(OpContext $c, string $templateId, array $parsed): array
    {
        $known = array_flip(array_map('strval', array_column($this->store->items($c->instanceId, $templateId), 'id')));
        $knownSections = array_flip(array_map('strval', array_column($this->store->sections($c->instanceId, $templateId), 'id')));
        $rows = [];
        foreach ($parsed as $item) {
            $raw = $item['raw'];
            $path = $item['path'];
            $source = $item['sourceItemId'];
            if ($source !== null && !isset($known[$source]) && $this->store->tombstoneTemplate($c->instanceId, 'item', $source) !== $templateId) {
                throw new OpRejection(OpRejection::NOT_FOUND);
            }
            $sectionId = ChecklistInput::nullableUuidV7($raw['sectionId'] ?? null, $path . '.sectionId');
            if ($sectionId !== null && !isset($knownSections[$sectionId]) && $this->store->tombstoneTemplate($c->instanceId, 'section', $sectionId) !== $templateId) {
                throw new OpRejection(OpRejection::NOT_FOUND);
            }
            $sectionTitle = $sectionId === null ? null : ChecklistInput::text($raw['sectionTitle'] ?? null, $path . '.sectionTitle', 1, 100);
            if ($sectionId === null && ($raw['sectionTitle'] ?? null) !== null) {
                throw OpRejection::invalid($path . '.sectionTitle', 'Only an item in a section has a section title.');
            }
            $fields = self::textFields(['text' => $raw['text'] ?? null] + array_intersect_key($raw, ['note' => true, 'required' => true]), $path);
            $rows[] = [
                'id'             => $item['id'],
                'source_item_id' => $source,
                'section_id'     => $sectionId,
                'section_title'  => $sectionTitle,
                'text'           => $fields['text'],
                'note'           => $fields['note'] ?? null,
                'required'       => (int) ($fields['required'] ?? true),
                'position'       => ChecklistInput::position($raw['position'] ?? null, $path . '.position'),
            ];
        }

        return $rows;
    }

    private function assertRunQuotas(OpContext $c, string $templateId): void
    {
        $active = $this->store->count("SELECT COUNT(*) FROM checklist_run WHERE instance_id = ? AND template_id = ? AND status = 'in_progress' AND deleted_at IS NULL", [$c->instanceId, $templateId]);
        if ($active >= self::MAX_ACTIVE_RUNS) {
            throw OpRejection::limit('activeRuns');
        }
        if ($this->store->count('SELECT COUNT(*) FROM checklist_run WHERE instance_id = ? AND template_id = ?', [$c->instanceId, $templateId]) >= self::MAX_RUN_HISTORY) {
            throw OpRejection::limit('runHistory');
        }
        $since = ChecklistStore::format($c->now->modify('-24 hours'));
        if ($this->store->count('SELECT COUNT(*) FROM checklist_run WHERE instance_id = ? AND started_by_user_id = ? AND started_at > ?', [$c->instanceId, $c->userId, $since]) >= self::MAX_DAILY_STARTS) {
            throw OpRejection::limit('dailyStarts');
        }
    }

    private function runUpdate(OpContext $c): OpOutcome
    {
        ChecklistInput::allowOnly($c->payload, ['title'], 'payload');
        $target = ['title' => ChecklistInput::text($c->payload['title'] ?? null, 'payload.title', 1, 200)];
        $expected = $this->expected($c, $target, ['title' => static fn(mixed $v): string => ChecklistInput::text($v, 'expected.title', 1, 200)]);
        $run = $this->lockRun($c, $c->entityId);
        $decision = self::compare(['title' => $run['title']], $target, $expected);
        if ($decision === OpOutcome::CONFLICT) {
            $this->event($c, $c->entityId, ChecklistRunEventType::CONFLICT);
        }
        if ($decision !== OpOutcome::APPLIED) {
            return new OpOutcome($decision);
        }
        $this->update('checklist_run', $c, $c->entityId, $target);
        $this->event($c, $c->entityId, ChecklistRunEventType::RENAMED);

        return new OpOutcome(OpOutcome::APPLIED, [self::runUpsert($run)]);
    }

    private function runStatus(OpContext $c): OpOutcome
    {
        $this->emptyPayload($c, allowExpected: true);
        $target = self::RUN_STATUS_TARGET[$c->type->value];
        $expected = $c->expected ?? [];
        ChecklistInput::allowOnly($expected, ['status'], 'expected');
        $allowed = $target === 'in_progress' ? ['completed', 'abandoned'] : ['in_progress'];
        if (!in_array($expected['status'] ?? null, $allowed, true)) {
            throw OpRejection::invalid('expected.status', 'Required: the status the client saw (' . implode('|', $allowed) . ').');
        }

        $run = $this->lockRun($c, $c->entityId);
        $decision = self::compare(['status' => $run['status']], ['status' => $target], $expected);
        if ($decision === OpOutcome::CONFLICT) {
            $this->event($c, $c->entityId, ChecklistRunEventType::CONFLICT, null, (string) $run['status'], $target);
        }
        if ($decision !== OpOutcome::APPLIED) {
            return new OpOutcome($decision);
        }

        $now = ChecklistStore::format($c->now);
        if ($target === 'in_progress') {
            $this->store->connection()->executeStatement(
                "UPDATE checklist_run SET status = 'in_progress', completed_by_user_id = NULL, completed_at = NULL, missing_required_count = NULL, version = version + 1, updated_at = ?, updated_by_user_id = ? WHERE instance_id = ? AND id = ?",
                [$now, $c->userId, $c->instanceId, $c->entityId],
            );
        } else {
            $missing = $this->store->count("SELECT COUNT(*) FROM checklist_run_item WHERE instance_id = ? AND run_id = ? AND required = 1 AND state = 'unchecked'", [$c->instanceId, $c->entityId]);
            $this->store->connection()->executeStatement(
                'UPDATE checklist_run SET status = ?, completed_by_user_id = ?, completed_at = ?, missing_required_count = ?, version = version + 1, updated_at = ?, updated_by_user_id = ? WHERE instance_id = ? AND id = ?',
                [$target, $c->userId, $now, $missing, $now, $c->userId, $c->instanceId, $c->entityId],
            );
        }
        $this->event($c, $c->entityId, ChecklistRunEventType::STATUS_CHANGED, null, (string) $run['status'], $target);
        $changes = [self::runUpsert($run)];
        if ($run['template_id'] !== null) {
            $changes[] = self::upsert('template', (string) $run['template_id'], (string) $run['template_id']); // activeRunCount, lastRun
        }

        return new OpOutcome(OpOutcome::APPLIED, $changes);
    }

    private function runDelete(OpContext $c): OpOutcome
    {
        $this->emptyPayload($c);
        $run = $this->lockRun($c, $c->entityId, allowTrashed: true);
        if ($run['started_by_user_id'] !== $c->userId && $run['template_owner_user_id'] !== $c->userId) {
            throw new OpRejection(OpRejection::FORBIDDEN);
        }
        if ($run['deleted_at'] !== null) {
            return new OpOutcome(OpOutcome::NOOP);
        }
        $now = ChecklistStore::format($c->now);
        $this->store->connection()->executeStatement(
            'UPDATE checklist_run SET deleted_at = ?, deleted_by_user_id = ?, version = version + 1, updated_at = ?, updated_by_user_id = ? WHERE instance_id = ? AND id = ?',
            [$now, $c->userId, $now, $c->userId, $c->instanceId, $c->entityId],
        );
        $this->event($c, $c->entityId, ChecklistRunEventType::TRASHED);
        $changes = [['kind' => ChangeLog::KIND_COLLAPSE, 'entityType' => 'run', 'entityId' => $c->entityId, 'templateId' => $run['template_id'], 'runId' => $c->entityId]];
        if ($run['template_id'] !== null) {
            $changes[] = self::upsert('template', (string) $run['template_id'], (string) $run['template_id']);
        }

        return new OpOutcome(OpOutcome::APPLIED, $changes);
    }

    // ── Run items ────────────────────────────────────────────────────

    private function runItemSetState(OpContext $c): OpOutcome
    {
        ChecklistInput::allowOnly($c->payload, ['state'], 'payload');
        $state = $c->payload['state'] ?? null;
        if (!in_array($state, ['unchecked', 'checked', 'skipped'], true)) {
            throw OpRejection::invalid('payload.state', 'Must be unchecked, checked or skipped.');
        }
        $expected = $this->expected($c, ['state' => $state], ['state' => static function (mixed $v): string {
            if (!in_array($v, ['unchecked', 'checked', 'skipped'], true)) {
                throw OpRejection::invalid('expected.state', 'Must be unchecked, checked or skipped.');
            }

            return $v;
        }]);

        [$run, $item] = $this->lockRunItem($c);
        $this->assertInProgress($run);
        $decision = self::compare(['state' => $item['state']], ['state' => $state], $expected);
        if ($decision === OpOutcome::CONFLICT) {
            $this->event($c, (string) $run['id'], ChecklistRunEventType::CONFLICT, $c->entityId, (string) $item['state'], $state);
        }
        if ($decision !== OpOutcome::APPLIED) {
            // C-SEC-03: a noop (the state is already the target) records nothing: repeating it cannot flood the history.
            return new OpOutcome($decision);
        }
        $now = ChecklistStore::format($c->now);
        $this->store->connection()->executeStatement(
            'UPDATE checklist_run_item SET state = ?, state_changed_by_user_id = ?, state_changed_at = ?, client_state_changed_at = ?, version = version + 1, updated_at = ?, updated_by_user_id = ? WHERE instance_id = ? AND id = ?',
            [$state, $c->userId, $now, $c->clientAt === null ? null : ChecklistStore::format($c->clientAt), $now, $c->userId, $c->instanceId, $c->entityId],
        );
        $this->event($c, (string) $run['id'], ChecklistRunEventType::STATE_CHANGED, $c->entityId, (string) $item['state'], $state);

        return new OpOutcome(OpOutcome::APPLIED, [self::runItemUpsert($run, $c->entityId)]);
    }

    private function runItemCreate(OpContext $c): OpOutcome
    {
        $p = $c->payload;
        ChecklistInput::allowOnly($p, ['runId', 'sectionId', 'text', 'note', 'required', 'position'], 'payload');
        $this->noExpected($c);
        $runId = ChecklistInput::uuidV7($p['runId'] ?? null, 'payload.runId');
        $row = $this->itemFields(['id' => $c->entityId] + array_diff_key($p, ['runId' => true]), 'payload', false);

        $run = $this->lockRun($c, $runId);
        $this->assertInProgress($run);
        $sectionTitle = null;
        if ($row['sectionId'] !== null) {
            $sectionTitle = $this->store->connection()->fetchOne(
                'SELECT section_title FROM checklist_run_item WHERE instance_id = ? AND run_id = ? AND section_id = ? LIMIT 1',
                [$c->instanceId, $runId, $row['sectionId']],
            );
            if ($sectionTitle === false) {
                throw new OpRejection(OpRejection::NOT_FOUND);
            }
        }
        $counts = $this->store->connection()->fetchAssociative(
            'SELECT COUNT(*) AS total, COALESCE(SUM(ad_hoc), 0) AS ad_hoc FROM checklist_run_item WHERE instance_id = ? AND run_id = ?',
            [$c->instanceId, $runId],
        ) ?: [];
        if ((int) ($counts['ad_hoc'] ?? 0) >= self::MAX_AD_HOC) {
            throw OpRejection::limit('adHoc');
        }
        if ((int) ($counts['total'] ?? 0) >= self::MAX_RUN_ITEMS) {
            throw OpRejection::limit('runItems');
        }
        $now = ChecklistStore::format($c->now);
        $this->insert('checklist_run_item', [
            'id' => $c->entityId, 'instance_id' => $c->instanceId, 'run_id' => $runId, 'source_item_id' => null,
            'section_id' => $row['sectionId'], 'section_title' => $sectionTitle === null ? null : (string) $sectionTitle,
            'text' => $row['text'], 'note' => $row['note'], 'required' => (int) $row['required'], 'position' => $row['position'],
            'ad_hoc' => 1, 'state' => 'unchecked', 'version' => 1, 'updated_at' => $now, 'updated_by_user_id' => $c->userId,
        ]);
        $this->event($c, $runId, ChecklistRunEventType::ITEM_ADDED, $c->entityId);

        return new OpOutcome(OpOutcome::APPLIED, [self::runItemUpsert($run, $c->entityId)], [$c->entityId]);
    }

    private function runItemUpdate(OpContext $c): OpOutcome
    {
        ChecklistInput::allowOnly($c->payload, ['text', 'note', 'required'], 'payload');
        $target = self::textFields($c->payload, 'payload');
        $expected = $this->expected($c, $target, self::textFieldParsers());
        [$run, $item] = $this->lockRunItem($c);
        $this->assertInProgress($run);
        if (!(bool) $item['ad_hoc']) {
            throw new OpRejection(OpRejection::NOT_AD_HOC);
        }
        $decision = self::compare(self::currentTextFields($item), $target, $expected);
        if ($decision === OpOutcome::CONFLICT) {
            $this->event($c, (string) $run['id'], ChecklistRunEventType::CONFLICT, $c->entityId);
        }
        if ($decision !== OpOutcome::APPLIED) {
            return new OpOutcome($decision);
        }
        $this->update('checklist_run_item', $c, $c->entityId, $target);
        $this->event($c, (string) $run['id'], ChecklistRunEventType::ITEM_UPDATED, $c->entityId);

        return new OpOutcome(OpOutcome::APPLIED, [self::runItemUpsert($run, $c->entityId)]);
    }

    private function runItemDelete(OpContext $c): OpOutcome
    {
        $this->emptyPayload($c);
        [$run, $item] = $this->lockRunItem($c);
        $this->assertInProgress($run);
        if (!(bool) $item['ad_hoc']) {
            throw new OpRejection(OpRejection::NOT_AD_HOC);
        }
        $this->store->connection()->executeStatement('DELETE FROM checklist_run_item WHERE instance_id = ? AND id = ?', [$c->instanceId, $c->entityId]);
        $this->event($c, (string) $run['id'], ChecklistRunEventType::ITEM_REMOVED, $c->entityId);

        return new OpOutcome(OpOutcome::APPLIED, [[
            'kind' => ChangeLog::KIND_DELETE, 'entityType' => 'run_item', 'entityId' => $c->entityId,
            'templateId' => $run['template_id'], 'runId' => (string) $run['id'],
        ]]);
    }

    // ── Loading with access (SR-C2/C3/C5/C23) ────────────────────────

    /** @return array<string, mixed> */
    private function lockTemplate(OpContext $c, string $templateId, bool $ownerOnly = false, bool $allowTrashed = false): array
    {
        $template = $this->store->find('template', $c->instanceId, $templateId, true);
        if ($template === null) {
            throw new OpRejection(OpRejection::NOT_FOUND);
        }
        if (!$this->store->templateAccess($c->instanceId, $template, $c->userId, true)) {
            throw new OpRejection($this->store->hadShare($c->instanceId, $templateId, $c->userId) ? OpRejection::ACCESS_REVOKED : OpRejection::NOT_FOUND);
        }
        if ($ownerOnly && $template['owner_user_id'] !== $c->userId) {
            throw new OpRejection(OpRejection::FORBIDDEN);
        }
        if (!$allowTrashed && $template['deleted_at'] !== null) {
            throw new OpRejection(OpRejection::DELETED);
        }

        return $template;
    }

    /** @return array{0: array<string, mixed>, 1: array<string, mixed>} */
    private function lockTemplateChild(OpContext $c, string $entityType): array
    {
        $row = $this->store->find($entityType, $c->instanceId, $c->entityId);
        if ($row === null) {
            $templateId = $this->store->tombstoneTemplate($c->instanceId, $entityType, $c->entityId);
            $template = $templateId === null ? null : $this->store->find('template', $c->instanceId, $templateId);
            if ($template !== null && $this->store->templateAccess($c->instanceId, $template, $c->userId)) {
                throw new OpRejection(OpRejection::DELETED);
            }
            throw new OpRejection(OpRejection::NOT_FOUND);
        }
        $template = $this->lockTemplate($c, (string) $row['template_id']);
        $row = $this->store->find($entityType, $c->instanceId, $c->entityId, true) ?? throw new OpRejection(OpRejection::DELETED);

        return [$template, $row];
    }

    /** @return array<string, mixed> */
    private function lockRun(OpContext $c, string $runId, bool $allowTrashed = false): array
    {
        $run = $this->store->find('run', $c->instanceId, $runId, true);
        if ($run === null) {
            throw new OpRejection(OpRejection::NOT_FOUND);
        }
        if (!$this->store->runAccess($c->instanceId, $run, $c->userId, true)) {
            throw new OpRejection($this->store->hadRunAccess($c->instanceId, $run, $c->userId) ? OpRejection::ACCESS_REVOKED : OpRejection::NOT_FOUND);
        }
        if (!$allowTrashed && $run['deleted_at'] !== null) {
            throw new OpRejection(OpRejection::DELETED);
        }

        return $run;
    }

    /** @return array{0: array<string, mixed>, 1: array<string, mixed>} */
    private function lockRunItem(OpContext $c): array
    {
        $item = $this->store->find('run_item', $c->instanceId, $c->entityId);
        if ($item === null) {
            $runId = $this->store->tombstoneRun($c->instanceId, $c->entityId);
            $run = $runId === null ? null : $this->store->find('run', $c->instanceId, $runId);
            if ($run !== null && $this->store->runAccess($c->instanceId, $run, $c->userId)) {
                throw new OpRejection(OpRejection::DELETED);
            }
            throw new OpRejection(OpRejection::NOT_FOUND);
        }
        $run = $this->lockRun($c, (string) $item['run_id']);
        $item = $this->store->find('run_item', $c->instanceId, $c->entityId, true) ?? throw new OpRejection(OpRejection::DELETED);

        return [$run, $item];
    }

    /** @param array<string, mixed> $run */
    private function assertInProgress(array $run): void
    {
        if ($run['status'] !== 'in_progress') {
            throw new OpRejection(OpRejection::RUN_NOT_IN_PROGRESS);
        }
    }

    private function assertSectionOf(OpContext $c, ?string $sectionId, string $templateId): void
    {
        if ($sectionId === null) {
            return;
        }
        $section = $this->store->find('section', $c->instanceId, $sectionId);
        if ($section === null || $section['template_id'] !== $templateId) {
            throw new OpRejection(OpRejection::NOT_FOUND);
        }
    }

    // ── Compare-and-set and writes ───────────────────────────────────

    /**
     * C0 4.3: every changed field must still hold the value the client saw. A field already at the target is
     * ignored; all fields at the target is `noop`.
     *
     * @param array<string, mixed> $current
     * @param array<string, mixed> $target
     * @param array<string, mixed> $expected
     */
    public static function compare(array $current, array $target, array $expected): string
    {
        $changed = false;
        foreach ($target as $field => $value) {
            $now = self::normalize($current[$field] ?? null);
            if ($now === self::normalize($value)) {
                continue;
            }
            $changed = true;
            if (!array_key_exists($field, $expected) || $now !== self::normalize($expected[$field])) {
                return OpOutcome::CONFLICT;
            }
        }

        return $changed ? OpOutcome::APPLIED : OpOutcome::NOOP;
    }

    private static function normalize(mixed $value): mixed
    {
        if (is_bool($value)) {
            return $value ? 1 : 0;
        }
        if (is_int($value) || (is_string($value) && ctype_digit($value) && strlen($value) === 1)) {
            return (int) $value;
        }

        return $value === '' ? null : $value;
    }

    /**
     * SR-C18: `expected` is required for every changed field and holds exactly those fields; values follow the same
     * rules as the payload.
     *
     * @param array<string, mixed>                  $target
     * @param array<string, callable(mixed): mixed> $parsers
     * @return array<string, mixed>
     */
    private function expected(OpContext $c, array $target, array $parsers): array
    {
        if ($target === []) {
            throw OpRejection::invalid('payload', 'At least one field is required.');
        }
        $expected = $c->expected ?? [];
        ChecklistInput::allowOnly($expected, array_keys($target), 'expected');
        $parsed = [];
        foreach (array_keys($target) as $field) {
            if (!array_key_exists($field, $expected)) {
                throw OpRejection::invalid('expected.' . $field, 'Required: the value the client saw before the change.');
            }
            $parsed[$field] = $parsers[$field]($expected[$field]);
        }

        return $parsed;
    }

    private function noExpected(OpContext $c): void
    {
        if ($c->expected !== null && $c->expected !== []) {
            throw OpRejection::invalid('expected', 'Not used by this operation.');
        }
    }

    private function emptyPayload(OpContext $c, bool $allowExpected = false): void
    {
        ChecklistInput::allowOnly($c->payload, [], 'payload');
        if (!$allowExpected) {
            $this->noExpected($c);
        }
    }

    /**
     * @param array<string, mixed> $p
     * @return array{text?: string, note?: ?string, required?: bool}
     */
    private static function textFields(array $p, string $path): array
    {
        $fields = [];
        if (array_key_exists('text', $p)) {
            $fields['text'] = ChecklistInput::text($p['text'], $path . '.text', 1, 500);
        }
        if (array_key_exists('note', $p)) {
            $fields['note'] = ChecklistInput::optionalText($p['note'], $path . '.note', 1000, true);
        }
        if (array_key_exists('required', $p)) {
            $fields['required'] = ChecklistInput::bool($p['required'], $path . '.required');
        }

        return $fields;
    }

    /** @return array<string, callable(mixed): mixed> */
    private static function textFieldParsers(): array
    {
        return [
            'text'     => static fn(mixed $v): string => ChecklistInput::text($v, 'expected.text', 1, 500),
            'note'     => static fn(mixed $v): ?string => ChecklistInput::optionalText($v, 'expected.note', 1000, true),
            'required' => static fn(mixed $v): bool => ChecklistInput::bool($v, 'expected.required'),
        ];
    }

    /**
     * @param array<string, mixed> $row
     * @return array<string, mixed>
     */
    private static function currentTextFields(array $row): array
    {
        return ['text' => $row['text'], 'note' => $row['note'], 'required' => (bool) $row['required']];
    }

    /**
     * @param array<string, mixed> $item
     * @return array{id: string, sectionId: ?string, text: string, note: ?string, required: bool, position: string}
     */
    private function itemFields(array $item, string $path, bool $nested): array
    {
        ChecklistInput::allowOnly($item, ['id', 'sectionId', 'text', 'note', 'required', 'position'], $path);
        $fields = self::textFields(['text' => $item['text'] ?? null] + array_intersect_key($item, ['note' => true, 'required' => true]), $path);

        return [
            'id'        => $nested ? ChecklistInput::uuidV7($item['id'] ?? null, $path . '.id') : (string) $item['id'],
            'sectionId' => ChecklistInput::nullableUuidV7($item['sectionId'] ?? null, $path . '.sectionId'),
            'text'      => $fields['text'] ?? '',
            'note'      => $fields['note'] ?? null,
            'required'  => $fields['required'] ?? true,
            'position'  => ChecklistInput::position($item['position'] ?? null, $path . '.position'),
        ];
    }

    /** @param array{id: string, sectionId: ?string, text: string, note: ?string, required: bool, position: string} $row */
    private function insertItem(OpContext $c, string $templateId, array $row, string $now): void
    {
        $this->insert('checklist_item', [
            'id' => $row['id'], 'instance_id' => $c->instanceId, 'template_id' => $templateId, 'section_id' => $row['sectionId'],
            'text' => $row['text'], 'note' => $row['note'], 'required' => (int) $row['required'], 'position' => $row['position'],
            'version' => 1, 'updated_at' => $now, 'updated_by_user_id' => $c->userId,
        ]);
    }

    /**
     * @param array<string, mixed> $row
     * @param array<string, mixed> $target
     * @param array<string, mixed> $expected
     */
    private function applyTemplateChild(OpContext $c, string $entityType, array $row, array $target, array $expected): OpOutcome
    {
        $current = $entityType === 'item' ? self::currentTextFields($row) + $row : $row;
        $decision = self::compare($current, $target, $expected);
        if ($decision !== OpOutcome::APPLIED) {
            return new OpOutcome($decision);
        }
        $templateId = (string) $row['template_id'];
        $this->update($entityType === 'item' ? 'checklist_item' : 'checklist_section', $c, $c->entityId, $target);
        $this->touchTemplate($c, $templateId);

        return new OpOutcome(OpOutcome::APPLIED, [
            self::upsert($entityType, $c->entityId, $templateId),
            self::upsert('template', $templateId, $templateId),
        ]);
    }

    /** @param array<string, mixed> $fields camelCase or column names */
    private function update(string $table, OpContext $c, string $id, array $fields): void
    {
        $set = [];
        $params = [];
        foreach ($fields as $field => $value) {
            $set[] = strtolower((string) preg_replace('/[A-Z]/', '_$0', $field)) . ' = ?';
            $params[] = is_bool($value) ? (int) $value : $value;
        }
        $now = ChecklistStore::format($c->now);
        array_push($params, $now, $c->userId, $c->instanceId, $id);
        $this->store->connection()->executeStatement(
            'UPDATE ' . $table . ' SET ' . implode(', ', $set) . ', version = version + 1, updated_at = ?, updated_by_user_id = ? WHERE instance_id = ? AND id = ?',
            $params,
        );
    }

    private function touchTemplate(OpContext $c, string $templateId): void
    {
        $this->store->connection()->executeStatement(
            'UPDATE checklist_template SET version = version + 1, updated_at = ?, updated_by_user_id = ? WHERE instance_id = ? AND id = ?',
            [ChecklistStore::format($c->now), $c->userId, $c->instanceId, $templateId],
        );
    }

    /** @param array<string, mixed> $row */
    private function insert(string $table, array $row): void
    {
        try {
            $this->store->connection()->insert($table, $row);
        } catch (UniqueConstraintViolationException) {
            // SR-C7: an existing id (any instance, any owner, trash) — one answer for every case, no content.
            throw new OpRejection(OpRejection::CONFLICT_ID);
        }
    }

    /**
     * Records a run event and counts it on the run and on the participant (C-SEC-03, N3). Past
     * MAX_RUN_EVENTS_PER_USER of this user or MAX_RUN_EVENTS of the run only the start and a completion or
     * abandonment are still recorded; anything else (including reopen) is limit_exceeded `runEvents`. Both checks
     * are conditional UPDATEs (atomic); the run row is locked by the caller (or inserted in the same transaction) and
     * a refusal rolls the whole operation back.
     */
    private function event(OpContext $c, string $runId, string $type, ?string $runItemId = null, ?string $from = null, ?string $to = null): void
    {
        $db = $this->store->connection();
        $exempt = $type === ChecklistRunEventType::STARTED || ($type === ChecklistRunEventType::STATUS_CHANGED && $to !== 'in_progress');
        $counted = $db->executeStatement(
            'UPDATE checklist_run SET event_count = event_count + 1 WHERE instance_id = ? AND id = ?' . ($exempt ? '' : ' AND event_count < ?'),
            $exempt ? [$c->instanceId, $runId] : [$c->instanceId, $runId, self::MAX_RUN_EVENTS],
        );
        if ($counted === 0 && !$exempt) {
            throw OpRejection::limit('runEvents');
        }
        $db->executeStatement(
            'INSERT INTO checklist_run_user_quota (instance_id, run_id, user_id, event_count) VALUES (?, ?, ?, 0) ON DUPLICATE KEY UPDATE event_count = event_count',
            [$c->instanceId, $runId, $c->userId],
        );
        $counted = $db->executeStatement(
            'UPDATE checklist_run_user_quota SET event_count = event_count + 1 WHERE instance_id = ? AND run_id = ? AND user_id = ?' . ($exempt ? '' : ' AND event_count < ?'),
            $exempt ? [$c->instanceId, $runId, $c->userId] : [$c->instanceId, $runId, $c->userId, self::MAX_RUN_EVENTS_PER_USER],
        );
        if ($counted === 0 && !$exempt) {
            throw OpRejection::limit('runEvents');
        }
        $db->insert('checklist_run_event', [
            'instance_id' => $c->instanceId, 'run_id' => $runId, 'type' => $type, 'user_id' => $c->userId,
            'server_at' => ChecklistStore::format($c->now), 'run_item_id' => $runItemId, 'from_value' => $from, 'to_value' => $to,
            'device_id' => $c->deviceId, 'op_id' => $c->opId,
            'client_at' => $c->clientAt === null ? null : ChecklistStore::format($c->clientAt),
        ]);
    }

    /** @return array{kind: string, entityType: string, entityId: string, templateId: ?string} */
    private static function upsert(string $entityType, string $entityId, ?string $templateId): array
    {
        return ['kind' => ChangeLog::KIND_UPSERT, 'entityType' => $entityType, 'entityId' => $entityId, 'templateId' => $templateId];
    }

    /**
     * @param array<string, mixed> $run
     * @return array{kind: string, entityType: string, entityId: string, templateId: ?string, runId: string}
     */
    private static function runUpsert(array $run): array
    {
        return ['kind' => ChangeLog::KIND_UPSERT, 'entityType' => 'run', 'entityId' => (string) $run['id'], 'templateId' => $run['template_id'], 'runId' => (string) $run['id']];
    }

    /**
     * @param array<string, mixed> $run
     * @return array{kind: string, entityType: string, entityId: string, templateId: ?string, runId: string}
     */
    private static function runItemUpsert(array $run, string $itemId): array
    {
        return ['kind' => ChangeLog::KIND_UPSERT, 'entityType' => 'run_item', 'entityId' => $itemId, 'templateId' => $run['template_id'], 'runId' => (string) $run['id']];
    }
}
