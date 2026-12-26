<?php

declare(strict_types=1);

namespace App\Tests\Functional;

use Lexik\Bundle\JWTAuthenticationBundle\Encoder\JWTEncoderInterface;
use MyDashboard\Shared\Testing\OpenApiContractAssertions;
use Nelmio\ApiDocBundle\ApiDocGenerator;
use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Bundle\FrameworkBundle\KernelBrowser;
use Symfony\Bundle\FrameworkBundle\Test\WebTestCase;
use Symfony\Component\Console\Input\ArrayInput;
use Symfony\Component\Console\Output\BufferedOutput;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\Routing\RouterInterface;

/**
 * W4: public catalogue (no JWT, no instance, ETag/304, allow-listed prefixes), request DTOs with
 * problem+json (K2) and the OpenAPI contract of translation-service.
 */
final class ApiContractTest extends WebTestCase
{
    use OpenApiContractAssertions;

    private const INSTANCE = '11111111-1111-4111-8111-111111111111';
    private const PRIVATE_KEY = 'shopping.w4PublicCatalogueProbe';
    private const PUBLIC_KEY = 'common.w4PublicCatalogueProbe';

    private KernelBrowser $client;

    protected function setUp(): void
    {
        parent::setUp();
        $this->client = static::createClient();
        self::assertSame('test', static::$kernel->getEnvironment());

        $application = new Application(static::$kernel);
        $application->setAutoExit(false);
        $output = new BufferedOutput();
        self::assertSame(0, $application->run(new ArrayInput(['command' => 'doctrine:migrations:migrate', '--no-interaction' => true]), $output), $output->fetch());
    }

    protected function tearDown(): void
    {
        foreach ([self::PRIVATE_KEY, self::PUBLIC_KEY] as $key) {
            $this->admin('DELETE', '/translation/admin/translations/' . rawurlencode($key));
        }
        parent::tearDown();
    }

    public function testPublicCatalogueNeedsNoTokenAndServesOnlyAllowListedPrefixes(): void
    {
        self::assertSame(201, $this->admin('POST', '/translation/admin/translations', [
            'translationKey' => self::PRIVATE_KEY, 'values' => ['en' => 'Private', 'pl' => 'Prywatne'],
        ])->getStatusCode());
        self::assertSame(201, $this->admin('POST', '/translation/admin/translations', [
            'translationKey' => self::PUBLIC_KEY, 'translationValueEn' => 'Public', 'translationValuePl' => 'Publiczne',
        ])->getStatusCode());

        $this->client->request('GET', '/translation/public/pl');
        $response = $this->client->getResponse();
        self::assertSame(200, $response->getStatusCode());
        $map = json_decode((string) $response->getContent(), true);
        self::assertSame('Sesja wygasła. Zaloguj się ponownie.', $map['auth.sessionExpired'] ?? null);
        self::assertSame('Publiczne', $map[self::PUBLIC_KEY] ?? null);
        self::assertArrayNotHasKey(self::PRIVATE_KEY, $map);
        foreach (array_keys($map) as $key) {
            self::assertMatchesRegularExpression('/^(auth|common|login|setPassword|checkout)\./', (string) $key);
        }

        $etag = (string) $response->headers->get('ETag');
        self::assertNotSame('', $etag);
        self::assertStringContainsString('public', (string) $response->headers->get('Cache-Control'));
        self::assertStringContainsString('max-age=300', (string) $response->headers->get('Cache-Control'));
        self::assertStringNotContainsString('no-store', (string) $response->headers->get('Cache-Control'), 'C24: explicitly public catalogue keeps its cache');

        $this->client->request('GET', '/translation/public/pl', server: ['HTTP_IF_NONE_MATCH' => $etag]);
        self::assertSame(304, $this->client->getResponse()->getStatusCode());
        self::assertSame('', (string) $this->client->getResponse()->getContent());

        $this->client->request('GET', '/translation/public/en', server: ['HTTP_IF_NONE_MATCH' => $etag]);
        self::assertSame(200, $this->client->getResponse()->getStatusCode(), 'another locale has another ETag');
    }

    public function testPublicCatalogueRejectsUnsupportedLocale(): void
    {
        $this->client->request('GET', '/translation/public/de');
        self::assertSame(404, $this->client->getResponse()->getStatusCode());
        self::assertStringContainsString('no-store', (string) $this->client->getResponse()->headers->get('Cache-Control'));
        self::assertSame('application/problem+json', $this->client->getResponse()->headers->get('Content-Type'));
    }

    public function testAdminValidationIsProblemJson(): void
    {
        $missingKey = $this->admin('POST', '/translation/admin/translations', ['values' => ['en' => 'a', 'pl' => 'b']]);
        self::assertSame(422, $missingKey->getStatusCode());
        self::assertSame('translationKey', json_decode((string) $missingKey->getContent(), true)['violations'][0]['propertyPath']);

        $missingLocale = $this->admin('POST', '/translation/admin/translations', ['translationKey' => self::PRIVATE_KEY, 'values' => ['en' => 'only en']]);
        self::assertSame(422, $missingLocale->getStatusCode());
        self::assertSame('values.pl', json_decode((string) $missingLocale->getContent(), true)['violations'][0]['propertyPath']);

        $this->client->request('GET', '/translation/translations');
        self::assertSame(401, $this->client->getResponse()->getStatusCode());
        self::assertSame('application/problem+json', $this->client->getResponse()->headers->get('Content-Type'));
    }

    public function testOpenApiDocumentsEveryRoute(): void
    {
        /** @var ApiDocGenerator $generator */
        $generator = static::getContainer()->get('nelmio_api_doc.generator.default');
        /** @var array<string, mixed> $spec */
        $spec = json_decode($generator->generate()->toJson(), true, 512, JSON_THROW_ON_ERROR);

        $routes = [];
        foreach (static::getContainer()->get(RouterInterface::class)->getRouteCollection() as $route) {
            $path = $route->getPath();
            if (!str_starts_with($path, '/translation/') || preg_match('#^/translation/docs(\.json)?$#', $path) === 1) {
                continue;
            }
            foreach ($route->getMethods() as $method) {
                $routes[] = $method . ' ' . $path;
            }
        }
        self::assertOpenApiContract($spec, $routes);
        self::assertSame([], $spec['paths']['/translation/public/{locale}']['get']['security'] ?? null, 'public endpoint without security');

        $created = $this->admin('POST', '/translation/admin/translations', [
            'translationKey' => self::PRIVATE_KEY, 'values' => ['en' => 'Private', 'pl' => 'Prywatne'],
        ]);
        self::assertMatchesSchema($spec, 'TranslationGroupView', json_decode((string) $created->getContent(), true));
    }

    /** @param array<string, mixed>|null $body */
    private function admin(string $method, string $uri, ?array $body = null): Response
    {
        /** @var JWTEncoderInterface $encoder */
        $encoder = static::getContainer()->get(JWTEncoderInterface::class);
        $token = $encoder->encode([
            'email' => 'admin@example.com', 'id' => 'admin', 'roles' => ['ROLE_ADMIN'], 'permissions' => ['platform.manage'],
            'instances' => [self::INSTANCE], 'instanceId' => self::INSTANCE,
        ]);

        $this->client->request($method, $uri, server: [
            'HTTP_AUTHORIZATION' => 'Bearer ' . $token,
            'HTTP_X_INSTANCE_ID' => self::INSTANCE,
            'CONTENT_TYPE' => 'application/json',
        ], content: $body === null ? null : json_encode($body, JSON_THROW_ON_ERROR));

        return $this->client->getResponse();
    }
}
