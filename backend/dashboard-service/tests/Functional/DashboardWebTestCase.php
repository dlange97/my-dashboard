<?php

declare(strict_types=1);

namespace App\Tests\Functional;

use Doctrine\ORM\EntityManagerInterface;
use Lexik\Bundle\JWTAuthenticationBundle\Encoder\JWTEncoderInterface;
use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Bundle\FrameworkBundle\KernelBrowser;
use Symfony\Bundle\FrameworkBundle\Test\WebTestCase;
use Symfony\Component\Console\Input\ArrayInput;
use Symfony\Component\Console\Output\BufferedOutput;
use Symfony\Component\HttpFoundation\Response;

/**
 * Functional tests against `dashboard_test`. Access tokens are signed with the service key,
 * exactly like auth-service does (claims: id, email, permissions, instances, instanceId).
 */
abstract class DashboardWebTestCase extends WebTestCase
{
    protected const INSTANCE_A = '11111111-1111-4111-8111-111111111111';
    protected const INSTANCE_B = '22222222-2222-4222-8222-222222222222';
    protected const ALL_PERMISSIONS = [
        'dashboard.view', 'todos.view', 'todos.manage', 'shopping.view', 'shopping.manage',
        'notes.view', 'notes.manage', 'checklists.view', 'checklists.manage',
    ];

    private const DATA_TABLES = [
        'shopping_list_product', 'shopping_list', 'note', 'todo_item',
        'checklist_run_user_quota', 'checklist_run_event', 'checklist_run_item', 'checklist_run', 'checklist_template_share', 'checklist_item',
        'checklist_section', 'checklist_template', 'checklist_change', 'checklist_change_counter', 'checklist_sync_op',
        'checklist_participant', 'revoked_user',
        'tracking_price_point', 'tracking_result', 'tracking_run', 'tracking_topic_seen', 'tracking_topic', 'tracking_budget', 'tracking_provider_state', 'tracking_settings',
    ];

    private static bool $migrated = false;

    protected KernelBrowser $client;

    protected function setUp(): void
    {
        parent::setUp();
        $this->client = static::createClient();
        \App\Tests\Support\AuthServiceFake::reset();

        if (!self::$migrated) {
            $application = new Application(static::$kernel);
            $application->setAutoExit(false);
            $output = new BufferedOutput();
            $code   = $application->run(
                new ArrayInput(['command' => 'doctrine:migrations:migrate', '--no-interaction' => true]),
                $output,
            );
            self::assertSame(0, $code, $output->fetch());
            self::$migrated = true;
        }

        $connection = $this->em()->getConnection();
        // Safety net: never purge anything but a *_test database.
        self::assertSame('test', static::$kernel->getEnvironment());
        self::assertStringEndsWith('_test', (string) $connection->getDatabase());
        foreach (self::DATA_TABLES as $table) {
            $connection->executeStatement('DELETE FROM ' . $table);
        }
    }

    protected function em(): EntityManagerInterface
    {
        return static::getContainer()->get(EntityManagerInterface::class);
    }

    /**
     * @param list<string>|null $permissions
     * @param list<string>|null $instances   null = legacy token without the claim
     * @param array<string, mixed> $extraClaims e.g. firstName / lastName
     */
    protected function token(
        string $userId = 'user-a',
        ?array $permissions = null,
        ?array $instances = [self::INSTANCE_A],
        ?string $instanceId = null,
        array $extraClaims = [],
    ): string {
        /** @var JWTEncoderInterface $encoder */
        $encoder = static::getContainer()->get(JWTEncoderInterface::class);

        $payload = [
            'email'       => $userId . '@example.com',
            'id'          => $userId,
            'roles'       => ['ROLE_USER'],
            'permissions' => $permissions ?? self::ALL_PERMISSIONS,
            'instanceId'  => $instanceId ?? ($instances !== null && count($instances) === 1 ? $instances[0] : null),
        ];
        if ($instances !== null) {
            $payload['instances'] = $instances;
        }
        $payload = $extraClaims + $payload;

        return $encoder->encode($payload);
    }

    /** @param array<string, mixed>|null $body */
    protected function api(
        string $method,
        string $uri,
        string $token,
        ?array $body = null,
        ?string $instanceId = self::INSTANCE_A,
    ): Response {
        $server = ['HTTP_AUTHORIZATION' => 'Bearer ' . $token, 'CONTENT_TYPE' => 'application/json'];
        if ($instanceId !== null) {
            $server['HTTP_X_INSTANCE_ID'] = $instanceId;
        }

        $this->client->request(
            $method,
            $uri,
            server: $server,
            content: $body === null ? null : json_encode($body, JSON_THROW_ON_ERROR),
        );

        return $this->client->getResponse();
    }

    /** @return array<mixed> */
    protected function json(Response $response): array
    {
        $data = json_decode((string) $response->getContent(), true);
        self::assertIsArray($data, (string) $response->getContent());

        return $data;
    }

    /**
     * Creates a list as $owner in $instance through the API and returns its JSON.
     *
     * @return array<string, mixed>
     */
    protected function createList(string $owner = 'user-a', string $instance = self::INSTANCE_A): array
    {
        $response = $this->api(
            'POST',
            '/dashboard/shopping-lists',
            $this->token($owner, instances: [$instance]),
            ['name' => 'Groceries', 'products' => [['name' => 'Milk'], ['name' => 'Bread', 'qty' => 2]]],
            $instance,
        );
        self::assertSame(201, $response->getStatusCode(), (string) $response->getContent());

        return $this->json($response);
    }

    /** @param list<string> $userIds */
    protected function shareListDirectly(int $listId, array $userIds): void
    {
        // Shortcut: sets the share without going through the API (no ResourceShared event).
        $this->em()->getConnection()->executeStatement(
            'UPDATE shopping_list SET shared_with_user_ids = ? WHERE id = ?',
            [json_encode($userIds, JSON_THROW_ON_ERROR), $listId],
        );
    }
}
