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
 * Functional tests against `events_test`. Access tokens are signed with the service key,
 * exactly like auth-service does (claims: id, email, permissions, instances, instanceId).
 */
abstract class EventsWebTestCase extends WebTestCase
{
    protected const INSTANCE_A = '11111111-1111-4111-8111-111111111111';
    protected const INSTANCE_B = '22222222-2222-4222-8222-222222222222';
    protected const ALL_PERMISSIONS = [
        'dashboard.view', 'events.view', 'events.manage', 'map.view', 'routes.manage',
    ];

    private const DATA_TABLES = ['route', 'map_point', 'event', 'revoked_user'];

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
     */
    protected function token(
        string $userId = 'user-a',
        ?array $permissions = null,
        ?array $instances = [self::INSTANCE_A],
        ?string $instanceId = null,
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
}
