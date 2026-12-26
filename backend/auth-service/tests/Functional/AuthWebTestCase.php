<?php

declare(strict_types=1);

namespace App\Tests\Functional;

use App\Entity\Instance;
use App\Entity\User;
use Doctrine\ORM\EntityManagerInterface;
use Ramsey\Uuid\Uuid;
use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Bundle\FrameworkBundle\KernelBrowser;
use Symfony\Bundle\FrameworkBundle\Test\WebTestCase;
use Symfony\Component\Console\Input\ArrayInput;
use Symfony\Component\Console\Output\BufferedOutput;
use Symfony\Component\HttpFoundation\Cookie;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\PasswordHasher\Hasher\UserPasswordHasherInterface;

/**
 * Functional tests against the `auth_test` database (doctrine dbname_suffix in when@test).
 * The schema is migrated once per PHPUnit process; data tables are emptied before every test.
 */
abstract class AuthWebTestCase extends WebTestCase
{
    protected const PASSWORD = 'Secret123!';

    /** C-SEC-01: what a browser sends with a same-origin fetch (logout and refresh side effects need it). */
    protected const SAME_ORIGIN = ['HTTP_SEC_FETCH_SITE' => 'same-origin'];

    private const DATA_TABLES = [
        'access_request',
        'refresh_token',
        'user_instance',
        'user_invite',
        'checkout_invite',
        '`user`',
        'instance',
        'jwt_session_setting',
    ];

    private static bool $migrated = false;

    protected KernelBrowser $client;

    protected function setUp(): void
    {
        parent::setUp();
        $this->client = static::createClient();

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

        $connection->executeStatement('SET FOREIGN_KEY_CHECKS = 0');
        foreach (self::DATA_TABLES as $table) {
            $connection->executeStatement('DELETE FROM ' . $table);
        }
        $connection->executeStatement('SET FOREIGN_KEY_CHECKS = 1');
    }

    protected function em(): EntityManagerInterface
    {
        return static::getContainer()->get(EntityManagerInterface::class);
    }

    protected function createInstance(string $subdomain): Instance
    {
        $instance = (new Instance())
            ->setId(Uuid::uuid4()->toString())
            ->setName(ucfirst($subdomain))
            ->setSubdomain($subdomain);
        $this->em()->persist($instance);
        $this->em()->flush();

        return $instance;
    }

    /** @param list<Instance> $instances */
    protected function createUser(
        string $email,
        array $instances = [],
        string $role = 'ROLE_USER',
        ?string $primaryInstanceId = null,
        string $status = User::STATUS_ACTIVE,
    ): User {
        /** @var UserPasswordHasherInterface $hasher */
        $hasher = static::getContainer()->get(UserPasswordHasherInterface::class);

        $user = new User();
        $user->setId(Uuid::uuid4()->toString());
        $user->setEmail($email);
        $user->setRoles([$role]);
        $user->setStatus($status);
        $user->setPassword($hasher->hashPassword($user, self::PASSWORD));
        $user->setInstanceId($primaryInstanceId);
        foreach ($instances as $instance) {
            $user->addInstance($instance);
        }

        $this->em()->persist($user);
        $this->em()->flush();

        return $user;
    }

    /**
     * @param array<string, mixed>  $body
     * @param array<string, string> $server
     */
    protected function postJson(string $uri, ?array $body = null, array $server = []): Response
    {
        $this->client->request(
            'POST',
            $uri,
            server: ['CONTENT_TYPE' => 'application/json', 'HTTP_ACCEPT' => 'application/json'] + $server,
            content: $body === null ? null : json_encode($body, JSON_THROW_ON_ERROR),
        );

        return $this->client->getResponse();
    }

    protected function login(string $email, bool $mobile = false): Response
    {
        $response = $this->postJson(
            '/auth/login',
            ['email' => $email, 'password' => self::PASSWORD],
            $mobile ? ['HTTP_X_CLIENT_TYPE' => 'mobile'] : [],
        );
        self::assertSame(200, $response->getStatusCode(), 'login failed: ' . $response->getContent());

        return $response;
    }

    /** @return array<string, mixed> */
    protected function json(Response $response): array
    {
        $data = json_decode((string) $response->getContent(), true);
        self::assertIsArray($data, (string) $response->getContent());

        return $data;
    }

    protected function cookie(Response $response, string $name, string $path): ?Cookie
    {
        foreach ($response->headers->getCookies() as $cookie) {
            if ($cookie->getName() === $name && $cookie->getPath() === $path) {
                return $cookie;
            }
        }

        return null;
    }
}
