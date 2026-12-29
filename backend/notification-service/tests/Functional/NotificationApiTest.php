<?php

declare(strict_types=1);

namespace App\Tests\Functional;

use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Component\Console\Tester\CommandTester;

/**
 * Inbox and templates, incl. K4 scopes: inbox = current instance only (strict), templates = global.
 */
final class NotificationApiTest extends NotificationWebTestCase
{
    public function testInboxLifecycle(): void
    {
        $user = $this->token('user-a');

        $created = $this->api('POST', '/notification/inbox', $user, ['title' => 'Hi', 'body' => 'There']);
        self::assertSame(201, $created->getStatusCode(), (string) $created->getContent());
        $id = $this->json($created)['id'];

        $inbox = $this->json($this->api('GET', '/notification/inbox', $user));
        self::assertSame(1, $inbox['unreadCount']);

        self::assertSame(200, $this->api('PATCH', '/notification/inbox/' . $id . '/read', $user)->getStatusCode());
        self::assertSame(0, $this->json($this->api('GET', '/notification/inbox', $user))['unreadCount']);
        self::assertSame(200, $this->api('PUT', '/notification/inbox/' . $id, $user, ['title' => 'Edited'])->getStatusCode());

        $other = $this->token('user-b');
        self::assertSame(403, $this->api('PATCH', '/notification/inbox/' . $id . '/read', $other)->getStatusCode());
        self::assertSame(403, $this->api('DELETE', '/notification/inbox/' . $id, $other)->getStatusCode());

        self::assertSame(204, $this->api('DELETE', '/notification/inbox/' . $id, $user)->getStatusCode());
        self::assertSame(204, $this->api('DELETE', '/notification/inbox', $user)->getStatusCode());
    }

    public function testInboxScopeIsStrict(): void
    {
        $connection = $this->em()->getConnection();
        foreach ([self::INSTANCE_A, self::INSTANCE_B, null] as $i => $instance) {
            $connection->executeStatement(
                "INSERT INTO inbox_notification (recipient_user_id, recipient_email, type, title, body, is_read, created_at, instance_id) VALUES ('user-a', 'a@example.com', 'x', ?, 'b', 0, NOW(), ?)",
                ['n' . $i, $instance],
            );
        }

        $inbox = $this->json($this->api('GET', '/notification/inbox', $this->token('user-a')));

        self::assertSame(1, $inbox['unreadCount'], 'only instance A: not instance B, not unassigned rows (K5 strict)');
        self::assertSame(403, $this->api('GET', '/notification/inbox', $this->token('user-a'), instanceId: self::INSTANCE_B)->getStatusCode());
    }

    public function testTemplatesAreGlobalAndNeedSettingsPermissions(): void
    {
        $admin = $this->token('admin');
        $templates = $this->json($this->api('GET', '/notification/settings/templates', $admin));
        self::assertNotEmpty($templates);

        // Created by instance A, visible from instance B (global scope).
        $adminB = $this->token('admin', instances: [self::INSTANCE_B]);
        $fromB  = $this->api('GET', '/notification/settings/templates/resource-shared-note', $adminB, instanceId: self::INSTANCE_B);
        self::assertSame(200, $fromB->getStatusCode(), (string) $fromB->getContent());

        $update = $this->api('PUT', '/notification/settings/templates/resource-shared-note', $admin, [
            'channels' => ['inbox' => ['enabled' => true, 'title' => 'T', 'body' => 'B']],
        ]);
        self::assertSame(200, $update->getStatusCode(), (string) $update->getContent());
        self::assertSame(200, $this->api('GET', '/notification/settings/templates/resource-shared-note', $admin)->getStatusCode());

        $viewer = $this->token('viewer', ['settings.view']);
        self::assertSame(403, $this->api('PUT', '/notification/settings/templates/resource-shared-note', $viewer, [])->getStatusCode());
        self::assertSame(403, $this->api('GET', '/notification/settings/templates', $this->token('x', ['dashboard.view']))->getStatusCode());
    }

    public function testBackfill(): void
    {
        $connection = $this->em()->getConnection();
        $connection->executeStatement(
            "INSERT INTO inbox_notification (recipient_user_id, recipient_email, type, title, body, is_read, created_at) VALUES ('user-a', 'a@example.com', 'x', 't', 'b', 0, NOW())",
        );
        $file = sys_get_temp_dir() . '/map-' . bin2hex(random_bytes(4)) . '.json';
        file_put_contents($file, json_encode(['users' => ['user-a' => self::INSTANCE_A]]));

        $tester = new CommandTester((new Application(static::$kernel))->find('app:backfill-instance-id'));
        self::assertSame(0, $tester->execute(['file' => $file]));
        unlink($file);

        self::assertSame([self::INSTANCE_A], $connection->fetchFirstColumn('SELECT instance_id FROM inbox_notification'));
    }
}
