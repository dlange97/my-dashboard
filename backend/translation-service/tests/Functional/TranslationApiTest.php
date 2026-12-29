<?php

declare(strict_types=1);

namespace App\Tests\Functional;

use Lexik\Bundle\JWTAuthenticationBundle\Encoder\JWTEncoderInterface;
use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Bundle\FrameworkBundle\Test\WebTestCase;
use Symfony\Component\Console\Input\ArrayInput;
use Symfony\Component\Console\Output\BufferedOutput;

/**
 * Seeded translation auth.sessionExpired (backlog F1 #4) and K4 instance verification.
 * Read-only against `translations_test` (schema + seeds from migrations).
 */
final class TranslationApiTest extends WebTestCase
{
    private const INSTANCE = '11111111-1111-4111-8111-111111111111';

    private function request(string $instanceId, string $locale = 'en'): \Symfony\Component\HttpFoundation\Response
    {
        static::ensureKernelShutdown();
        $client = static::createClient();
        self::assertSame('test', static::$kernel->getEnvironment());

        $application = new Application(static::$kernel);
        $application->setAutoExit(false);
        $output = new BufferedOutput();
        self::assertSame(0, $application->run(new ArrayInput(['command' => 'doctrine:migrations:migrate', '--no-interaction' => true]), $output), $output->fetch());

        /** @var JWTEncoderInterface $encoder */
        $encoder = static::getContainer()->get(JWTEncoderInterface::class);
        $token   = $encoder->encode([
            'email' => 'u@example.com', 'id' => 'u', 'roles' => ['ROLE_USER'], 'permissions' => [],
            'instances' => [self::INSTANCE], 'instanceId' => self::INSTANCE,
        ]);

        $client->request('GET', '/translation/translations?locale=' . $locale, server: [
            'HTTP_AUTHORIZATION' => 'Bearer ' . $token,
            'HTTP_X_INSTANCE_ID' => $instanceId,
        ]);

        return $client->getResponse();
    }

    public function testSessionExpiredTranslationIsServed(): void
    {
        $en = json_decode((string) $this->request(self::INSTANCE)->getContent(), true);
        self::assertSame('Your session has expired. Please sign in again.', $en['auth.sessionExpired'] ?? null);

        $pl = json_decode((string) $this->request(self::INSTANCE, 'pl')->getContent(), true);
        self::assertSame('Sesja wygasła. Zaloguj się ponownie.', $pl['auth.sessionExpired'] ?? null);
    }

    public function testForeignInstanceIsForbidden(): void
    {
        self::assertSame(403, $this->request('22222222-2222-4222-8222-222222222222')->getStatusCode());
    }

    /** C24: user data is never stored in an HTTP cache, also not an error answer. */
    public function testAuthenticatedResponsesAreNoStore(): void
    {
        foreach ([self::INSTANCE => 200, '22222222-2222-4222-8222-222222222222' => 403] as $instance => $status) {
            $response = $this->request($instance);
            self::assertSame($status, $response->getStatusCode());
            self::assertStringContainsString('no-store', (string) $response->headers->get('Cache-Control'));
            self::assertStringNotContainsString('public', (string) $response->headers->get('Cache-Control'));
            self::assertSame('no-cache', $response->headers->get('Pragma'));
        }
    }
}
