<?php

declare(strict_types=1);

namespace App\Tests\Functional;

use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Component\Console\Tester\CommandTester;

/**
 * K4: X-Instance-Id verified against the JWT, Doctrine `instance` filter, backfill command.
 */
final class InstanceIsolationTest extends DashboardWebTestCase
{
    public function testForeignInstanceHeaderIsForbidden(): void
    {
        $response = $this->api('GET', '/dashboard/notes', $this->token(), instanceId: self::INSTANCE_B);

        self::assertSame(403, $response->getStatusCode());
        self::assertSame('application/problem+json', $response->headers->get('Content-Type'));
        self::assertSame(403, $this->json($response)['status']);
    }

    public function testSingleInstanceIsUsedWithoutHeader(): void
    {
        $this->createList();

        $response = $this->api('GET', '/dashboard/shopping-lists', $this->token(), instanceId: null);

        self::assertSame(200, $response->getStatusCode());
        self::assertCount(1, $this->json($response));
    }

    public function testMultiInstanceUserNeedsHeader(): void
    {
        $token = $this->token(instances: [self::INSTANCE_A, self::INSTANCE_B]);

        self::assertSame(400, $this->api('GET', '/dashboard/notes', $token, instanceId: null)->getStatusCode());
    }

    public function testTokenWithoutMembershipIsRejected(): void
    {
        $legacy = $this->token(instances: null);

        self::assertSame(401, $this->api('GET', '/dashboard/notes', $legacy)->getStatusCode());
    }

    public function testDataIsFilteredByInstance(): void
    {
        $list  = $this->createList('user-a', self::INSTANCE_A);
        $token = $this->token('user-a', instances: [self::INSTANCE_A, self::INSTANCE_B]);

        self::assertCount(1, $this->json($this->api('GET', '/dashboard/shopping-lists', $token, instanceId: self::INSTANCE_A)));
        self::assertCount(0, $this->json($this->api('GET', '/dashboard/shopping-lists', $token, instanceId: self::INSTANCE_B)));

        // A row of another instance does not exist for this request (404, not 403).
        $other = $this->api('GET', '/dashboard/shopping-lists/' . $list['id'], $token, instanceId: self::INSTANCE_B);
        self::assertSame(404, $other->getStatusCode());
        $bought = $this->api(
            'PATCH',
            sprintf('/dashboard/shopping-lists/%d/products/%d/bought', $list['id'], $list['products'][0]['id']),
            $token,
            ['bought' => true],
            self::INSTANCE_B,
        );
        self::assertSame(404, $bought->getStatusCode());

        $stored = $this->em()->getConnection()->fetchFirstColumn('SELECT DISTINCT instance_id FROM shopping_list_product');
        self::assertSame([self::INSTANCE_A], $stored, 'products are stamped with the verified instance');
    }

    public function testBackfillFillsOnlyMissingInstanceIds(): void
    {
        $list = $this->createList('user-a');
        $connection = $this->em()->getConnection();
        $connection->executeStatement('UPDATE shopping_list SET instance_id = NULL');
        $connection->executeStatement('UPDATE shopping_list_product SET instance_id = NULL');
        $connection->executeStatement(
            "INSERT INTO note (title, content, owner_id, shared_with_user_ids, created_at, updated_at, instance_id) VALUES ('n', '', 'user-b', '[]', NOW(), NOW(), ?)",
            [self::INSTANCE_B],
        );

        $file = sys_get_temp_dir() . '/map-' . bin2hex(random_bytes(4)) . '.json';
        file_put_contents($file, json_encode(['users' => ['user-a' => self::INSTANCE_A, 'user-b' => self::INSTANCE_A]]));
        $tester = new CommandTester((new Application(static::$kernel))->find('app:backfill-instance-id'));

        self::assertSame(0, $tester->execute(['file' => $file, '--dry-run' => true]));
        self::assertNull($connection->fetchOne('SELECT instance_id FROM shopping_list WHERE id = ?', [$list['id']]));

        self::assertSame(0, $tester->execute(['file' => $file]));
        unlink($file);

        self::assertSame(self::INSTANCE_A, $connection->fetchOne('SELECT instance_id FROM shopping_list WHERE id = ?', [$list['id']]));
        self::assertSame([self::INSTANCE_A], $connection->fetchFirstColumn('SELECT DISTINCT instance_id FROM shopping_list_product'));
        self::assertSame(self::INSTANCE_B, $connection->fetchOne("SELECT instance_id FROM note WHERE owner_id = 'user-b'"), 'existing values are kept');

        self::assertSame(1, $tester->execute(['file' => '/nonexistent.json']));
    }
}
