<?php

declare(strict_types=1);

namespace App\Tests\Functional\Checklist;

use App\Tests\Functional\DashboardWebTestCase;
use Doctrine\DBAL\Connection;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\Uid\Uuid;

/** Helpers for the checklist tests: operation envelopes, sync calls, fixtures built through the API. */
abstract class ChecklistTestCase extends DashboardWebTestCase
{
    protected const DEVICE = '0b9a5d3e-6c1f-4a2b-9d8e-7f6a5b4c3d2e';

    private int $seq = 0;

    protected function setUp(): void
    {
        parent::setUp();
        static::getContainer()->get('cache.checklist_limiter_test')->clear();
        $this->seq = 0;
    }

    protected static function id(): string
    {
        return Uuid::v7()->toRfc4122();
    }

    protected function db(): Connection
    {
        return $this->em()->getConnection();
    }

    /**
     * @param array<string, mixed>      $payload
     * @param array<string, mixed>|null $expected
     * @return array<string, mixed>
     */
    protected function op(string $type, string $entityId, array $payload = [], ?array $expected = null, string $instance = self::INSTANCE_A): array
    {
        $op = [
            'opId' => self::id(), 'deviceId' => self::DEVICE, 'seq' => ++$this->seq, 'instanceId' => $instance,
            'type' => $type, 'entityId' => $entityId, 'payload' => (object) $payload, 'clientAt' => '2026-12-24T10:00:00.000Z',
        ];
        if ($expected !== null) {
            $op['expected'] = $expected;
        }

        return $op;
    }

    /** @param list<array<string, mixed>> $ops */
    protected function syncRaw(string $token, array $ops, ?string $cursor = null, string $instance = self::INSTANCE_A, string $clientVersion = '1.0.0'): Response
    {
        $this->client->request('POST', '/dashboard/checklists/sync', server: [
            'HTTP_AUTHORIZATION' => 'Bearer ' . $token,
            'HTTP_X_INSTANCE_ID' => $instance,
            'HTTP_X_CLIENT_VERSION' => $clientVersion,
            'CONTENT_TYPE' => 'application/json',
        ], content: json_encode(['cursor' => $cursor, 'ops' => $ops], JSON_THROW_ON_ERROR));

        return $this->client->getResponse();
    }

    /**
     * @param list<array<string, mixed>> $ops
     * @return array<string, mixed>
     */
    protected function sync(string $token, array $ops, ?string $cursor = null, string $instance = self::INSTANCE_A): array
    {
        $response = $this->syncRaw($token, $ops, $cursor ?? $this->headCursor($token, $instance), $instance);
        self::assertSame(200, $response->getStatusCode(), (string) $response->getContent());

        return $this->json($response);
    }

    /**
     * A log cursor at the current head: the helpers do not start a full download (limited to 60 per hour) on every call.
     */
    protected function headCursor(string $token, string $instance = self::INSTANCE_A): string
    {
        $claims = json_decode((string) base64_decode(strtr(explode('.', $token)[1], '-_', '+/')), true);
        $seq = (int) $this->db()->fetchOne('SELECT last_seq FROM checklist_change_counter WHERE instance_id = ?', [$instance]);

        return static::getContainer()->get(\App\Checklist\CursorCodec::class)->encode((string) $claims['id'], $instance, ['m' => 'l', 's' => $seq, 'k' => 0, 'l' => '']);
    }

    /**
     * One operation, its result.
     *
     * @param array<string, mixed> $op
     * @return array<string, mixed>
     */
    protected function apply(string $token, array $op, string $instance = self::INSTANCE_A): array
    {
        $results = $this->sync($token, [$op], null, $instance)['results'];
        self::assertCount(1, $results);

        return $results[0];
    }

    /** @return array<string, mixed> */
    protected function changes(string $token, ?string $cursor = null, string $instance = self::INSTANCE_A, int $limit = 500): array
    {
        $query = http_build_query(array_filter(['cursor' => $cursor, 'limit' => $limit], static fn($v) => $v !== null));
        $this->client->request('GET', '/dashboard/checklists/changes?' . $query, server: [
            'HTTP_AUTHORIZATION' => 'Bearer ' . $token, 'HTTP_X_INSTANCE_ID' => $instance, 'HTTP_X_CLIENT_VERSION' => '1.0.0',
        ]);
        $response = $this->client->getResponse();
        self::assertSame(200, $response->getStatusCode(), (string) $response->getContent());

        return $this->json($response);
    }

    /**
     * Reads the whole feed from $cursor on.
     *
     * @return array{changes: list<array<string, mixed>>, cursor: string}
     */
    protected function drain(string $token, ?string $cursor = null, string $instance = self::INSTANCE_A, int $limit = 500): array
    {
        $all = [];
        for ($i = 0; $i < 200; ++$i) {
            $page = $this->changes($token, $cursor, $instance, $limit);
            array_push($all, ...$page['changes']);
            $cursor = $page['cursor'];
            if (!$page['hasMore']) {
                return ['changes' => $all, 'cursor' => (string) $cursor];
            }
        }
        self::fail('The feed did not end.');
    }

    /**
     * Template with one section and $items items (the first one in the section).
     *
     * @param list<string>|null $permissions
     * @return array{template: string, section: string, items: list<string>}
     */
    protected function createTemplate(string $owner = 'user-a', int $items = 2, string $instance = self::INSTANCE_A, string $title = 'Packing', ?array $permissions = null): array
    {
        $template = self::id();
        $section = self::id();
        $itemIds = [];
        $payloadItems = [];
        for ($i = 0; $i < $items; ++$i) {
            $itemIds[] = $id = self::id();
            $payloadItems[] = ['id' => $id, 'sectionId' => $i === 0 ? $section : null, 'text' => 'Item ' . $i, 'position' => sprintf('a%03d', $i), 'required' => $i % 2 === 0];
        }
        $result = $this->apply($this->token($owner, $permissions, [$instance]), $this->op('template.create', $template, [
            'title' => $title, 'sections' => [['id' => $section, 'title' => 'Documents', 'position' => 'a']], 'items' => $payloadItems,
        ], null, $instance), $instance);
        self::assertSame('applied', $result['status'], json_encode($result, JSON_THROW_ON_ERROR));

        return ['template' => $template, 'section' => $section, 'items' => $itemIds];
    }

    protected function templateVersion(string $templateId): int
    {
        return (int) $this->db()->fetchOne('SELECT version FROM checklist_template WHERE id = ?', [$templateId]);
    }

    /**
     * Starts a run with the server snapshot.
     *
     * @param array{template: string, section: string, items: list<string>} $fixture
     * @return array{run: string, runItems: list<string>}
     */
    protected function startRun(array $fixture, string $user = 'user-a', string $instance = self::INSTANCE_A): array
    {
        $run = self::id();
        $items = [];
        $runItems = [];
        foreach ($fixture['items'] as $i => $itemId) {
            $runItems[] = $id = self::id();
            $items[] = ['id' => $id, 'sourceItemId' => $itemId, 'text' => 'ignored', 'position' => sprintf('a%03d', $i)];
        }
        $result = $this->apply($this->token($user, instances: [$instance]), $this->op('run.start', $run, [
            'templateId' => $fixture['template'], 'templateVersionAtStart' => $this->templateVersion($fixture['template']), 'items' => $items,
        ], null, $instance), $instance);
        self::assertSame('applied', $result['status'], json_encode($result, JSON_THROW_ON_ERROR));

        return ['run' => $run, 'runItems' => $runItems];
    }

    protected function share(string $templateId, string $recipient, string $owner = 'user-a', string $instance = self::INSTANCE_A): Response
    {
        return $this->api('POST', '/dashboard/checklists/templates/' . $templateId . '/share', $this->token($owner, instances: [$instance]), ['userId' => $recipient], $instance);
    }

    protected function unshare(string $templateId, string $recipient, string $owner = 'user-a'): Response
    {
        return $this->api('DELETE', '/dashboard/checklists/templates/' . $templateId . '/share/' . $recipient, $this->token($owner));
    }

    /**
     * @param list<array<string, mixed>> $changes
     * @return list<string> "kind:entityType:entityId"
     */
    protected static function keys(array $changes): array
    {
        return array_map(static fn(array $c): string => $c['kind'] . ':' . $c['entityType'] . ':' . $c['entityId'], $changes);
    }
}
