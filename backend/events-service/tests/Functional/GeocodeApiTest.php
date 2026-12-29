<?php

declare(strict_types=1);

namespace App\Tests\Functional;

use App\Geocoding\GeocodeCache;
use App\Tests\Support\NominatimFake;
use Monolog\Handler\TestHandler;
use Monolog\Level;
use Monolog\LogRecord;
use Psr\Cache\CacheItemPoolInterface;
use Symfony\Component\HttpClient\Response\MockResponse;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\Lock\LockFactory;

/**
 * G1: geocoding proxy GET /events/geocode/search|reverse (model GEO-xx + addendum GEO-P..), against NominatimFake.
 */
final class GeocodeApiTest extends EventsWebTestCase
{
    private const VIEW_ONLY = ['events.view', 'map.view'];

    /** @var array<string, string|false> */
    private array $envBackup = [];

    /** @var list<string> log lines of every request of the test (all channels, after processors) */
    private array $logs = [];

    protected function setUp(): void
    {
        parent::setUp();
        NominatimFake::reset();
        $this->em()->getConnection()->executeStatement('DELETE FROM ' . GeocodeCache::TABLE);
        $pool = static::getContainer()->get('cache.geocoding_state');
        self::assertInstanceOf(CacheItemPoolInterface::class, $pool);
        $pool->clear();
    }

    protected function tearDown(): void
    {
        foreach ($this->envBackup as $name => $value) {
            if ($value === false) {
                unset($_ENV[$name], $_SERVER[$name]);
                putenv($name);
            } else {
                $_ENV[$name] = $_SERVER[$name] = $value;
                putenv($name . '=' . $value);
            }
        }
        $this->envBackup = [];
        parent::tearDown();
    }

    // ── Authorization and instance (GEO-01..04) ────────────────────────────

    public function testRequiresToken(): void
    {
        $this->client->request('GET', '/events/geocode/search?q=Krakow');

        self::assertSame(401, $this->client->getResponse()->getStatusCode());
        self::assertSame([], NominatimFake::$calls);
    }

    public function testEventsViewWithoutManageIsForbidden(): void
    {
        $token = $this->token(permissions: self::VIEW_ONLY);

        foreach (['GET', 'HEAD'] as $method) {
            self::assertSame(403, $this->api($method, '/events/geocode/search?q=Krakow', $token)->getStatusCode(), $method);
            self::assertSame(403, $this->api($method, '/events/geocode/reverse?lat=50.06&lon=19.94', $token)->getStatusCode(), $method);
        }
        self::assertSame([], NominatimFake::$calls);
    }

    public function testForeignInstanceIsForbidden(): void
    {
        $response = $this->api('GET', '/events/geocode/search?q=Krakow', $this->token(), instanceId: self::INSTANCE_B);

        self::assertSame(403, $response->getStatusCode());
        self::assertSame([], NominatimFake::$calls);
    }

    public function testOnlyGetIsRouted(): void
    {
        self::assertSame(405, $this->api('POST', '/events/geocode/search?q=Krakow', $this->token())->getStatusCode());
    }

    // ── Contract (GEO-P08) ────────────────────────────────────────────────

    public function testSearchReturnsOnlyTheContractFields(): void
    {
        $response = $this->api('GET', '/events/geocode/search?q=Krak%C3%B3w', $this->token());

        self::assertSame(200, $response->getStatusCode(), (string) $response->getContent());
        $body = $this->json($response);
        self::assertSame(['items', 'attribution', 'attributionUrl'], array_keys($body));
        self::assertSame('Dane © OpenStreetMap contributors, ODbL', $body['attribution']);
        self::assertSame('https://www.openstreetmap.org/copyright', $body['attributionUrl']);
        self::assertSame(
            [['lat' => 50.0614, 'lon' => 19.9366, 'displayName' => 'Kraków, województwo małopolskie', 'type' => 'city']],
            $body['items'],
        );
        $this->assertPrivateHeaders($response);
    }

    public function testReverseReturnsOneItemOrNull(): void
    {
        $found = $this->api('GET', '/events/geocode/reverse?lat=50.061412&lon=19.936601', $this->token());
        self::assertSame(200, $found->getStatusCode(), (string) $found->getContent());
        $body = $this->json($found);
        self::assertSame(['item', 'attribution', 'attributionUrl'], array_keys($body));
        self::assertSame('Kraków, województwo małopolskie', $body['item']['displayName']);
        $this->assertPrivateHeaders($found);

        NominatimFake::next(static fn (): MockResponse => NominatimFake::json(['error' => 'Unable to geocode']));
        $none = $this->json($this->api('GET', '/events/geocode/reverse?lat=54.5&lon=18.5', $this->token()));
        self::assertNull($none['item']);

        $call = $this->upstreamQuery(0);
        self::assertSame('/reverse', $call['path']);
        self::assertSame(['lat' => '50.06141', 'lon' => '19.9366', 'format' => 'jsonv2', 'addressdetails' => '1', 'zoom' => '18', 'accept-language' => 'pl'], $call['query']);
    }

    // ── What reaches Nominatim (GEO-P07, GEO-P23, GEO-34) ─────────────────────

    public function testUpstreamRequestIsBuiltServerSideAndCarriesNoClientData(): void
    {
        $this->client->request(
            'GET',
            '/events/geocode/search?q=' . rawurlencode('war&limit=50&bbox=1,2,3,4') . '&lang=en&lat=52.2297&lon=21.0122',
            server: [
                'HTTP_AUTHORIZATION'   => 'Bearer ' . $this->token(),
                'HTTP_X_INSTANCE_ID'   => self::INSTANCE_A,
                'HTTP_X_FORWARDED_FOR' => '203.0.113.9',
                'HTTP_COOKIE'          => 'session=abc',
                'HTTP_REFERER'         => 'https://app.example/events',
                'HTTP_ACCEPT_LANGUAGE' => 'de-DE',
                'HTTP_USER_AGENT'      => 'browser-ua',
            ],
        );
        self::assertSame(200, $this->client->getResponse()->getStatusCode(), (string) $this->client->getResponse()->getContent());

        self::assertCount(1, NominatimFake::$calls);
        $call = $this->upstreamQuery(0);
        self::assertSame('https', $call['scheme']);
        self::assertSame('nominatim.openstreetmap.org', $call['host']);
        self::assertSame(443, $call['port']);
        self::assertSame('/search', $call['path']);
        self::assertSame(['q' => 'war&limit=50&bbox=1,2,3,4', 'format' => 'jsonv2', 'addressdetails' => '1', 'limit' => '5', 'accept-language' => 'en', 'viewbox' => '20.51,52.73,21.51,51.73'], $call['query']);

        $names = array_map(static fn (string $line): string => strtolower(trim(explode(':', $line, 2)[0])), NominatimFake::$calls[0]['headers']);
        self::assertSame([], array_diff($names, ['user-agent', 'accept']), implode(', ', $names));
        self::assertContains('User-Agent: MyDashboard-events/1.0', NominatimFake::$calls[0]['headers']);
        $all = implode("\n", NominatimFake::$calls[0]['headers']) . NominatimFake::$calls[0]['url'];
        foreach (['203.0.113.9', 'session=abc', 'app.example', 'de-DE', 'browser-ua', 'Bearer', self::INSTANCE_A, 'user-a'] as $leak) {
            self::assertStringNotContainsString($leak, $all);
        }
    }

    // ── Validation and normalization ──────────────────────────────────────

    /** @return iterable<string, array{string, int, string}> */
    public static function invalidRequests(): iterable
    {
        yield 'unknown osm_tag' => ['/events/geocode/search?q=Krakow&osm_tag=place', 400, 'unknown_parameter'];
        yield 'client limit' => ['/events/geocode/search?q=Krakow&limit=50', 400, 'unknown_parameter'];
        yield 'client bbox' => ['/events/geocode/search?q=Krakow&bbox=1,2,3,4', 400, 'unknown_parameter'];
        yield 'reverse radius' => ['/events/geocode/reverse?lat=50&lon=19&radius=5000', 400, 'unknown_parameter'];
        yield 'array parameter' => ['/events/geocode/search?q[]=Krakow', 400, 'invalid_query'];
        yield 'repeated parameter' => ['/events/geocode/search?q=Krakow&q=Warszawa', 400, 'invalid_query'];
        yield 'missing q' => ['/events/geocode/search', 400, 'query_too_short'];
        yield 'too short' => ['/events/geocode/search?q=ab', 400, 'query_too_short'];
        yield 'too short after normalization' => ['/events/geocode/search?q=' . rawurlencode("a\u{200B}\u{202E}b  "), 400, 'query_too_short'];
        // G1-S01: the input to the public geocoder is bounded.
        yield 'too long (101 characters, 3 terms)' => ['/events/geocode/search?q=' . rawurlencode(implode(' ', array_fill(0, 3, str_repeat('a', 33)))), 400, 'query_too_long'];
        yield 'too many terms (11, G1-R01)' => ['/events/geocode/search?q=' . rawurlencode(implode(' ', array_fill(0, 11, 'ul'))), 400, 'query_too_long'];
        yield 'term too long (41)' => ['/events/geocode/search?q=' . str_repeat('a', 41), 400, 'query_too_long'];
        yield 'raw too long' => ['/events/geocode/search?q=' . str_repeat('a', 1001), 400, 'query_too_long'];
        yield 'no letters' => ['/events/geocode/search?q=' . rawurlencode('!!! ...'), 400, 'invalid_query'];
        yield 'control character' => ['/events/geocode/search?q=' . rawurlencode("Krak\u{0001}ow"), 400, 'invalid_query'];
        yield 'line break' => ['/events/geocode/search?q=' . rawurlencode("Krakow\r\nX-Header: 1"), 400, 'invalid_query'];
        yield 'invalid utf-8' => ['/events/geocode/search?q=%C3%28abc', 400, 'invalid_query'];
        yield 'language' => ['/events/geocode/search?q=Krakow&lang=de', 400, 'invalid_language'];
        yield 'bias lat only' => ['/events/geocode/search?q=Krakow&lat=50', 400, 'invalid_coordinates'];
        yield 'reverse missing lon' => ['/events/geocode/reverse?lat=50', 400, 'invalid_coordinates'];
        yield 'reverse lat range' => ['/events/geocode/reverse?lat=91&lon=19', 400, 'invalid_coordinates'];
        yield 'reverse lon range' => ['/events/geocode/reverse?lat=50&lon=-180.5', 400, 'invalid_coordinates'];
        yield 'reverse exponent' => ['/events/geocode/reverse?lat=5e1&lon=19', 400, 'invalid_coordinates'];
        yield 'reverse NaN' => ['/events/geocode/reverse?lat=NaN&lon=19', 400, 'invalid_coordinates'];
        yield 'reverse hex' => ['/events/geocode/reverse?lat=0x10&lon=19', 400, 'invalid_coordinates'];
    }

    /** @dataProvider invalidRequests */
    #[\PHPUnit\Framework\Attributes\DataProvider('invalidRequests')]
    public function testInvalidRequestsAre400WithoutUpstreamCall(string $uri, int $status, string $code): void
    {
        $response = $this->api('GET', $uri, $this->token());

        self::assertSame($status, $response->getStatusCode(), (string) $response->getContent());
        self::assertSame('application/problem+json', $response->headers->get('Content-Type'));
        self::assertSame($code, $this->json($response)['code']);
        self::assertSame([], NominatimFake::$calls);
        $this->assertPrivateHeaders($response);
    }

    public function testLongestAllowedQueryPasses(): void
    {
        // 100 characters, 10 terms (G1-R01), the longest term 40 characters.
        $terms = array_merge([str_repeat('k', 40)], array_fill(0, 9, str_repeat('w', 4)));
        $query = implode(' ', $terms) . str_repeat('x', 100 - mb_strlen(implode(' ', $terms)));
        self::assertSame(100, mb_strlen($query));

        $response = $this->api('GET', '/events/geocode/search?q=' . rawurlencode($query), $this->token());

        self::assertSame(200, $response->getStatusCode(), (string) $response->getContent());
        self::assertSame($query, $this->upstreamQuery(0)['query']['q']);
    }

    public function testQueryIsNormalizedServerSide(): void
    {
        $raw = "  \u{202E}Krak\u{200B}ów\u{2066}   Rynek\tGłówny  ";

        $response = $this->api('GET', '/events/geocode/search?q=' . rawurlencode($raw), $this->token());

        self::assertSame(200, $response->getStatusCode(), (string) $response->getContent());
        self::assertSame('Kraków Rynek Główny', $this->upstreamQuery(0)['query']['q']);
    }

    public function testUpstreamContentIsSanitizedAndEscaped(): void
    {
        NominatimFake::next(static fn (): MockResponse => NominatimFake::json([
            NominatimFake::place("<img src=x onerror=alert(1)>\u{202E}gpj.exe", 50.0, 20.0, ['type' => 'House Number!']),
            NominatimFake::place('OutOfRange', 90.5, 19.9),
            array_replace(NominatimFake::place('NotANumber', 50.0, 20.0), ['lat' => 'NaN']),
            NominatimFake::place(str_repeat('Długa nazwa ', 1000), 51.0, 21.0, ['type' => 'street'], ['city' => 'Lublin']),
            ['lat' => '52.0', 'lon' => '21.0', 'name' => ['array']],
        ]));

        $response = $this->api('GET', '/events/geocode/search?q=Krakow', $this->token());

        self::assertSame(200, $response->getStatusCode(), (string) $response->getContent());
        $raw = (string) $response->getContent();
        self::assertStringNotContainsString('<', $raw, 'HTML must be JSON-escaped');
        self::assertStringNotContainsString('secret', $raw, '`extratags` must never leave the proxy');
        self::assertStringNotContainsString('osm_id', $raw);
        $items = $this->json($response)['items'];
        self::assertCount(2, $items);
        self::assertSame('<img src=x onerror=alert(1)>gpj.exe', $items[0]['displayName'], 'bidi override removed, markup kept as text');
        self::assertNull($items[0]['type']);
        self::assertLessThanOrEqual(255, mb_strlen($items[1]['displayName']));
        self::assertStringStartsWith('Długa nazwa', $items[1]['displayName']);
        self::assertSame('street', $items[1]['type']);
        foreach ($items as $item) {
            self::assertSame(['lat', 'lon', 'displayName', 'type'], array_keys($item));
        }

        $payload = (string) $this->em()->getConnection()->fetchOne('SELECT payload FROM ' . GeocodeCache::TABLE);
        self::assertStringNotContainsString('secret', $payload, 'only the normalized result is cached');
        self::assertStringNotContainsString("\u{202E}", $payload);
    }

    // ── Limits (GEO-P20) ──────────────────────────────────────────────────

    public function testSearchLimitCountsCacheHitsAnd429HasRetryAfter(): void
    {
        $token = $this->token();
        for ($i = 0; $i < 8; $i++) {
            self::assertSame(200, $this->api('GET', '/events/geocode/search?q=Krakow', $token)->getStatusCode(), (string) $i);
        }
        self::assertCount(1, NominatimFake::$calls, 'requests 2..8 are cache hits');

        $limited = $this->api('GET', '/events/geocode/search?q=Krakow', $token);

        self::assertSame(429, $limited->getStatusCode());
        self::assertSame('rate_limited', $this->json($limited)['code']);
        self::assertGreaterThanOrEqual(1, (int) $limited->headers->get('Retry-After'));
        self::assertCount(1, NominatimFake::$calls);
        $this->assertPrivateHeaders($limited);

        // Another user of the same instance has an own budget.
        self::assertSame(200, $this->api('GET', '/events/geocode/search?q=Krakow', $this->token('user-b'))->getStatusCode());
    }

    public function testReverseHasItsOwnLimit(): void
    {
        $token = $this->token();
        for ($i = 0; $i < 5; $i++) {
            self::assertSame(200, $this->api('GET', '/events/geocode/reverse?lat=50.06&lon=19.94', $token)->getStatusCode());
        }
        self::assertSame(429, $this->api('GET', '/events/geocode/reverse?lat=50.06&lon=19.94', $token)->getStatusCode());
        self::assertSame(200, $this->api('GET', '/events/geocode/search?q=Krakow', $token)->getStatusCode(), 'search budget is separate');
    }

    public function testInstanceAndIpLimits(): void
    {
        $this->setEnv('GEOCODING_INSTANCE_PER_DAY', '2');
        self::assertSame(200, $this->api('GET', '/events/geocode/search?q=Krakow', $this->token('user-a'))->getStatusCode());
        self::assertSame(200, $this->api('GET', '/events/geocode/search?q=Krakow', $this->token('user-b'))->getStatusCode());
        self::assertSame(429, $this->api('GET', '/events/geocode/search?q=Krakow', $this->token('user-c'))->getStatusCode());
        $otherInstance = $this->token('user-d', instances: [self::INSTANCE_B]);
        self::assertSame(200, $this->api('GET', '/events/geocode/search?q=Krakow', $otherInstance, instanceId: self::INSTANCE_B)->getStatusCode());

        $this->setEnv('GEOCODING_INSTANCE_PER_DAY', '20000');
        $this->setEnv('GEOCODING_IP_PER_MINUTE', '1');
        static::getContainer()->get('cache.geocoding_state')->clear();
        self::assertSame(200, $this->api('GET', '/events/geocode/search?q=Krakow', $this->token('user-e'))->getStatusCode());
        self::assertSame(429, $this->api('GET', '/events/geocode/search?q=Krakow', $this->token('user-f'))->getStatusCode());
    }

    /** G1-S02: a request refused by a narrower limit must not spend the budget of the whole instance. */
    public function testRefusedRequestsDoNotSpendTheInstanceBudget(): void
    {
        $this->setEnv('GEOCODING_INSTANCE_PER_DAY', '10');
        $tokenA = $this->token('user-a');
        for ($i = 0; $i < 8; $i++) {
            self::assertSame(200, $this->api('GET', '/events/geocode/search?q=Krakow', $tokenA)->getStatusCode(), (string) $i);
        }
        for ($i = 0; $i < 5; $i++) {
            self::assertSame(429, $this->api('GET', '/events/geocode/search?q=Krakow', $tokenA)->getStatusCode(), 'user minute limit');
        }

        // 8 of 10 instance requests used; the 5 refused ones did not count.
        $tokenB = $this->token('user-b');
        self::assertSame(200, $this->api('GET', '/events/geocode/search?q=Krakow', $tokenB)->getStatusCode());
        self::assertSame(200, $this->api('GET', '/events/geocode/search?q=Krakow', $tokenB)->getStatusCode());
        self::assertSame(429, $this->api('GET', '/events/geocode/search?q=Krakow', $tokenB)->getStatusCode(), 'instance budget spent');
    }

    // ── Cache (GEO-20, GEO-P15, D-7) ──────────────────────────────────────

    public function testCacheIsSharedAcrossInstancesAndKeyHasNoUserData(): void
    {
        self::assertSame(200, $this->api('GET', '/events/geocode/search?q=Krakow', $this->token('user-a'))->getStatusCode());
        $otherInstance = $this->token('user-b', instances: [self::INSTANCE_B]);
        self::assertSame(200, $this->api('GET', '/events/geocode/search?q=KRAKOW', $otherInstance, instanceId: self::INSTANCE_B)->getStatusCode());
        self::assertCount(1, NominatimFake::$calls, 'same normalized query from another instance is a hit');

        self::assertSame(200, $this->api('GET', '/events/geocode/search?q=Krakow&lang=en', $this->token('user-a'))->getStatusCode());
        self::assertCount(2, NominatimFake::$calls, 'language is part of the key');

        $rows = $this->em()->getConnection()->fetchAllAssociative('SELECT cache_key, payload FROM ' . GeocodeCache::TABLE);
        self::assertCount(2, $rows);
        foreach ($rows as $row) {
            self::assertMatchesRegularExpression('/^[0-9a-f]{64}$/', $row['cache_key']);
            self::assertNotSame(hash('sha256', 'krakow'), $row['cache_key'], 'keyed HMAC, not a plain hash');
            $stored = $row['cache_key'] . $row['payload'];
            foreach (['user-a', 'user-b', self::INSTANCE_A, self::INSTANCE_B, 'Krakow', '127.0.0.1'] as $userData) {
                self::assertStringNotContainsString($userData, $stored);
            }
        }
    }

    public function testErrorsAreNotCachedAndHitsWorkWithoutUpstream(): void
    {
        NominatimFake::next(static fn (): MockResponse => NominatimFake::json(['message' => 'boom'], 500));
        self::assertSame(503, $this->api('GET', '/events/geocode/search?q=Krakow', $this->token())->getStatusCode());
        self::assertSame(0, (int) $this->em()->getConnection()->fetchOne('SELECT COUNT(*) FROM ' . GeocodeCache::TABLE));

        self::assertSame(200, $this->api('GET', '/events/geocode/search?q=Krakow', $this->token())->getStatusCode());
        NominatimFake::always(static fn (): MockResponse => NominatimFake::json([], 500));
        self::assertSame(200, $this->api('GET', '/events/geocode/search?q=Krakow', $this->token())->getStatusCode(), 'served from cache');
        self::assertCount(2, NominatimFake::$calls);
    }

    // ── Failure handling (GEO-17/18/24, GEO-P04, GEO-P21) ─────────────────

    public function testCircuitBreakerOpensAfterFiveFailures(): void
    {
        NominatimFake::always(static fn (): MockResponse => NominatimFake::json(['message' => 'secret-marker'], 500));
        $token = $this->token();
        for ($i = 0; $i < 5; $i++) {
            $response = $this->api('GET', '/events/geocode/search?q=Krakow' . $i, $token);
            self::assertSame(503, $response->getStatusCode());
            self::assertSame('geocoding_unavailable', $this->json($response)['code']);
            self::assertStringNotContainsString('secret-marker', (string) $response->getContent());
            self::assertNotNull($response->headers->get('Retry-After'));
        }
        self::assertCount(5, NominatimFake::$calls);

        $open = $this->api('GET', '/events/geocode/search?q=Warszawa', $token);

        self::assertSame(503, $open->getStatusCode());
        self::assertSame('geocoding_unavailable', $this->json($open)['code']);
        self::assertGreaterThan(5, (int) $open->headers->get('Retry-After'));
        self::assertCount(5, NominatimFake::$calls, 'open circuit: no call to Nominatim');
    }

    /** G1-S01/R01: one instance with expensive (timing out) queries must not switch geocoding off for everybody. */
    public function testTimeoutsOfOneInstanceDoNotOpenTheCircuit(): void
    {
        NominatimFake::always(self::timeoutResponder());
        foreach (['user-a', 'user-b', 'user-c', 'user-d'] as $user) {
            $token = $this->token($user);
            for ($i = 0; $i < 3; $i++) {
                $response = $this->api('GET', '/events/geocode/search?q=' . $user . $i, $token);
                self::assertSame(503, $response->getStatusCode());
                self::assertSame('geocoding_unavailable', $this->json($response)['code']);
            }
        }
        self::assertCount(12, NominatimFake::$calls);

        NominatimFake::reset();
        $other = $this->api('GET', '/events/geocode/search?q=Warszawa', $this->token('user-e'));

        self::assertSame(200, $other->getStatusCode(), '12 timeouts of one instance: circuit stays closed');
        self::assertCount(1, NominatimFake::$calls);
    }

    /** G1-R01: after 3 timeouts in the window the caller is penalized with 429, Nominatim is not called. */
    public function testACallerWithThreeTimeoutsIsPenalized(): void
    {
        NominatimFake::always(self::timeoutResponder());
        $token = $this->token('user-a');
        for ($i = 0; $i < 3; $i++) {
            self::assertSame(503, $this->api('GET', '/events/geocode/search?q=Krakow' . $i, $token)->getStatusCode());
        }

        $penalized = $this->api('GET', '/events/geocode/search?q=Krakow9', $token);

        self::assertSame(429, $penalized->getStatusCode());
        self::assertSame('rate_limited', $this->json($penalized)['code']);
        self::assertGreaterThan(30, (int) $penalized->headers->get('Retry-After'));
        self::assertStringContainsString('no-store', (string) $penalized->headers->get('Cache-Control'));
        self::assertCount(3, NominatimFake::$calls, 'the penalty does not reach the geocoder');

        NominatimFake::reset();
        self::assertSame(200, $this->api('GET', '/events/geocode/search?q=Warszawa', $this->token('user-b'))->getStatusCode(), 'other users are not penalized');
    }

    public function testTimeoutsOfSeveralInstancesOpenTheCircuit(): void
    {
        NominatimFake::always(self::timeoutResponder());
        $callers = [
            [$this->token('a1'), self::INSTANCE_A, 3],
            [$this->token('a2'), self::INSTANCE_A, 3],
            [$this->token('b1', instances: [self::INSTANCE_B]), self::INSTANCE_B, 3],
            [$this->token('b2', instances: [self::INSTANCE_B]), self::INSTANCE_B, 1],
        ];
        foreach ($callers as $n => [$token, $instance, $count]) {
            for ($i = 0; $i < $count; $i++) {
                self::assertSame(503, $this->api('GET', '/events/geocode/search?q=Krakow' . $n . $i, $token, instanceId: $instance)->getStatusCode());
            }
        }
        self::assertCount(10, NominatimFake::$calls);

        $open = $this->api('GET', '/events/geocode/search?q=Warszawa', $this->token('user-c'));

        self::assertSame(503, $open->getStatusCode());
        self::assertGreaterThan(5, (int) $open->headers->get('Retry-After'));
        self::assertCount(10, NominatimFake::$calls, 'open circuit: no call to Nominatim');
    }

    private static function timeoutResponder(): \Closure
    {
        return static fn (): MockResponse => new MockResponse((static function (): \Generator {
            yield '';
        })(), ['response_headers' => ['content-type: application/json']]);
    }

    /** @return iterable<string, array{callable(): MockResponse}> */
    public static function badUpstreamResponses(): iterable
    {
        yield 'timeout' => [static fn (): MockResponse => new MockResponse((static function (): \Generator {
            yield '';
        })(), ['response_headers' => ['content-type: application/json']])];
        yield 'transport error' => [static fn (): MockResponse => new MockResponse('', ['error' => 'Connection refused for "https://nominatim.openstreetmap.org/search?q=SENTINEL"'])];
        yield 'too large without length' => [static fn (): MockResponse => new MockResponse((static function (): \Generator {
            for ($i = 0; $i < 40; $i++) {
                yield str_repeat(' ', 1024);
            }
        })(), ['response_headers' => ['content-type: application/json']])];
        yield 'too large by length' => [static fn (): MockResponse => new MockResponse('{}', ['response_headers' => ['content-type: application/json', 'content-length: 1048576']])];
        yield 'redirect' => [static fn (): MockResponse => new MockResponse('', ['http_code' => 302, 'response_headers' => ['location: http://mysql:3306/']])];
        yield 'html' => [static fn (): MockResponse => new MockResponse('<html></html>', ['response_headers' => ['content-type: text/html']])];
        yield 'invalid json' => [static fn (): MockResponse => new MockResponse('{"type":', ['response_headers' => ['content-type: application/json']])];
        yield 'deep json' => [static fn (): MockResponse => new MockResponse(str_repeat('[', 50) . str_repeat(']', 50), ['response_headers' => ['content-type: application/json']])];
    }

    /** @dataProvider badUpstreamResponses */
    #[\PHPUnit\Framework\Attributes\DataProvider('badUpstreamResponses')]
    public function testBadUpstreamResponsesAre503(callable $responder): void
    {
        NominatimFake::next($responder);

        $response = $this->api('GET', '/events/geocode/search?q=' . rawurlencode('ul. Testowa 7 SENTINEL'), $this->token());

        self::assertSame(503, $response->getStatusCode(), (string) $response->getContent());
        self::assertSame('geocoding_unavailable', $this->json($response)['code']);
        self::assertNotNull($response->headers->get('Retry-After'));
        self::assertCount(1, NominatimFake::$calls, 'no retry, no redirect follow-up');
        self::assertStringNotContainsString('SENTINEL', (string) $response->getContent());
        $this->collectLogs();
        $this->assertLogsDoNotContain(['SENTINEL', 'Testowa']);
    }

    /** Usage policy: a 429 / 403 from the public service stops further calls at once. */
    public function testThrottlingAnswerOpensTheCircuitAtOnce(): void
    {
        NominatimFake::next(static fn (): MockResponse => NominatimFake::json([], 429));
        self::assertSame(503, $this->api('GET', '/events/geocode/search?q=Krakow', $this->token())->getStatusCode());

        $next = $this->api('GET', '/events/geocode/search?q=Warszawa', $this->token());

        self::assertSame(503, $next->getStatusCode());
        self::assertGreaterThan(5, (int) $next->headers->get('Retry-After'));
        self::assertCount(1, NominatimFake::$calls);
    }

    /** @return iterable<string, array{string}> */
    public static function forbiddenGeocoderUrls(): iterable
    {
        yield 'mysql' => ['http://mysql:3306'];
        yield 'auth fpm' => ['http://auth-php:9000'];
        yield 'internal gateway' => ['http://nginx:8081'];
        yield 'ip literal' => ['http://10.0.0.5:2322'];
        yield 'user info' => ['https://user@nominatim.openstreetmap.org'];
        yield 'other host' => ['http://evil:2322'];
        yield 'path' => ['https://nominatim.openstreetmap.org/admin'];
        yield 'other port' => ['https://nominatim.openstreetmap.org:9200'];
    }

    /** @dataProvider forbiddenGeocoderUrls */
    #[\PHPUnit\Framework\Attributes\DataProvider('forbiddenGeocoderUrls')]
    public function testSwappedGeocoderHostIsRefused(string $url): void
    {
        $this->setEnv('GEOCODING_URL', $url);

        $response = $this->api('GET', '/events/geocode/search?q=Krakow', $this->token());

        self::assertSame(503, $response->getStatusCode());
        self::assertSame('geocoding_unavailable', $this->json($response)['code']);
        self::assertSame([], NominatimFake::$calls, 'nothing is sent to a host outside the allowlist');
    }

    public function testConcurrencyLimitAnswers503WithoutQueueing(): void
    {
        $locks = [];
        $factory = static::getContainer()->get(LockFactory::class);
        for ($slot = 0; $slot < 1; $slot++) {
            $lock = $factory->createLock('geocoding_slot_' . $slot);
            self::assertTrue($lock->acquire(false));
            $locks[] = $lock;
        }

        $response = $this->api('GET', '/events/geocode/search?q=Krakow', $this->token());

        self::assertSame(503, $response->getStatusCode());
        self::assertSame('1', $response->headers->get('Retry-After'));
        self::assertSame([], NominatimFake::$calls);
        foreach ($locks as $lock) {
            $lock->release();
        }
        self::assertSame(200, $this->api('GET', '/events/geocode/search?q=Krakow', $this->token())->getStatusCode());
    }

    public function testDisabledIs503GeocodingDisabled(): void
    {
        $this->setEnv('GEOCODING_ENABLED', 'false');

        foreach (['/events/geocode/search?q=warszawa', '/events/geocode/reverse?lat=52&lon=21'] as $uri) {
            $response = $this->api('GET', $uri, $this->token());
            self::assertSame(503, $response->getStatusCode());
            self::assertSame('geocoding_disabled', $this->json($response)['code']);
            self::assertNull($response->headers->get('Retry-After'));
            $this->assertPrivateHeaders($response);
        }
        self::assertSame([], NominatimFake::$calls);
    }

    /** G1-S10: a set but too short GEOCODING_CACHE_KEY_SECRET is a configuration error, not silently ignored. */
    public function testTooShortCacheKeySecretIsAConfigurationError(): void
    {
        $this->setEnv('GEOCODING_CACHE_KEY_SECRET', 'too-short');

        $response = $this->api('GET', '/events/geocode/search?q=Krakow', $this->token());

        self::assertSame(503, $response->getStatusCode());
        self::assertSame('geocoding_unavailable', $this->json($response)['code']);
        self::assertSame([], NominatimFake::$calls);
        $handler = $this->captureHandler();
        self::assertTrue($handler->hasCriticalThatContains('geocoding.misconfigured'));
        self::assertStringNotContainsString('too-short', implode("\n", array_map(
            static fn (LogRecord $r): string => $r->message . self::flatten($r->context),
            $handler->getRecords(),
        )));
    }

    /** G1-S08: an expected 503 is not an application error (no CRITICAL/ERROR per user request). */
    public function testGeocoding503IsNotLoggedAsAnError(): void
    {
        $this->setEnv('GEOCODING_ENABLED', 'false');
        self::assertSame(503, $this->api('GET', '/events/geocode/search?q=Krakow', $this->token())->getStatusCode());
        self::assertTrue($this->captureHandler()->hasInfoThatContains('geocoding.disabled'));
        $this->assertNoErrorRecords();

        $this->setEnv('GEOCODING_ENABLED', 'true');
        NominatimFake::always(static fn (): MockResponse => NominatimFake::json([], 500));
        $response = $this->api('GET', '/events/geocode/search?q=Krakow', $this->token());
        self::assertSame(503, $response->getStatusCode());
        self::assertSame('geocoding_unavailable', $this->json($response)['code']);
        $this->assertPrivateHeaders($response);
        self::assertTrue($this->captureHandler()->hasWarningThatContains('geocoding.request'));
        $this->assertNoErrorRecords();
    }

    public function testReadinessDoesNotDependOnTheGeocoder(): void
    {
        NominatimFake::always(static fn (): MockResponse => new MockResponse('', ['error' => 'down']));

        $this->client->request('GET', '/events/ready');
        self::assertSame(200, $this->client->getResponse()->getStatusCode(), (string) $this->client->getResponse()->getContent());
        self::assertSame([], NominatimFake::$calls);
        self::assertSame(503, $this->api('GET', '/events/geocode/search?q=Krakow', $this->token())->getStatusCode());
    }

    // ── Privacy of logs (GEO-31..33) ──────────────────────────────────────

    public function testNoQueryOrCoordinatesInAnyLogRecord(): void
    {
        $token = $this->token();
        NominatimFake::always(static fn (): MockResponse => NominatimFake::json(['message' => 'ul. Testowa 7 SENTINEL'], 500));

        $this->api('GET', '/events/geocode/search?q=' . rawurlencode('ul. Testowa 7 SENTINEL'), $token);
        $this->collectLogs();
        $this->api('GET', '/events/geocode/reverse?lat=50.12345&lon=19.98765', $token);
        $this->collectLogs();
        $this->api('GET', '/events/geocode/search?q=' . rawurlencode('Testowa SENTINEL') . '&osm_tag=x', $token);
        $this->collectLogs();
        NominatimFake::reset();
        $this->api('GET', '/events/geocode/search?q=' . rawurlencode('Testowa 9 SENTINEL'), $token);
        $this->collectLogs();

        self::assertNotSame([], $this->logs, 'the capture handler must see the framework records');
        self::assertStringContainsString('geocoding.request', implode("\n", $this->logs));
        self::assertStringContainsString('/events/geocode/search?[redacted]', implode("\n", $this->logs), 'router line kept, query cut');
        $this->assertLogsDoNotContain(['SENTINEL', 'Testowa', '50.12345', '19.98765', 'osm_tag']);
    }

    // ── helpers ───────────────────────────────────────────────────────────

    private function assertPrivateHeaders(Response $response): void
    {
        self::assertSame('no-store, private', $response->headers->get('Cache-Control'));
        foreach (['X-Cache', 'Age', 'X-Upstream-Time', 'Server-Timing'] as $header) {
            self::assertFalse($response->headers->has($header), $header);
        }
    }

    /** @return array{scheme: string, host: string, port: int, path: string, query: array<string, string>} */
    private function upstreamQuery(int $index): array
    {
        $url = NominatimFake::$calls[$index]['url'];
        $parts = parse_url($url);
        self::assertIsArray($parts);
        parse_str($parts['query'] ?? '', $query);
        /** @var array<string, string> $query */

        return [
            'scheme' => (string) ($parts['scheme'] ?? ''),
            'host'   => (string) ($parts['host'] ?? ''),
            'port'   => (int) ($parts['port'] ?? 443),
            'path'   => (string) ($parts['path'] ?? ''),
            'query'  => $query,
        ];
    }

    private function setEnv(string $name, string $value): void
    {
        if (!array_key_exists($name, $this->envBackup)) {
            $this->envBackup[$name] = $_ENV[$name] ?? getenv($name);
        }
        $_ENV[$name] = $_SERVER[$name] = $value;
        putenv($name . '=' . $value);
    }

    private function captureHandler(): TestHandler
    {
        $handler = $this->client->getContainer()->get('monolog.handler.capture_all');
        self::assertInstanceOf(TestHandler::class, $handler);

        return $handler;
    }

    private function assertNoErrorRecords(): void
    {
        $handler = $this->captureHandler();
        foreach ($handler->getRecords() as $record) {
            self::assertLessThan(Level::Error->value, $record->level->value, $record->channel . ' ' . $record->message);
        }
        $handler->clear();
    }

    private function collectLogs(): void
    {
        $handler = $this->captureHandler();
        foreach ($handler->getRecords() as $record) {
            self::assertInstanceOf(LogRecord::class, $record);
            $this->logs[] = $record->channel . ' ' . $record->message . ' ' . self::flatten($record->context) . ' ' . self::flatten($record->extra);
        }
        $handler->clear();
    }

    /** @param list<string> $needles */
    private function assertLogsDoNotContain(array $needles): void
    {
        $text = implode("\n", $this->logs);
        foreach ($needles as $needle) {
            self::assertStringNotContainsString($needle, $text);
            self::assertStringNotContainsString(rawurlencode($needle), $text);
        }
    }

    /** @param array<mixed> $values */
    private static function flatten(array $values): string
    {
        $out = [];
        array_walk_recursive($values, static function (mixed $value) use (&$out): void {
            if ($value instanceof \Throwable) {
                for ($e = $value; $e !== null; $e = $e->getPrevious()) {
                    $out[] = $e::class . ': ' . $e->getMessage() . ' ' . $e->getTraceAsString();
                }
            } elseif (is_scalar($value) || $value instanceof \Stringable) {
                $out[] = (string) $value;
            } elseif (is_object($value)) {
                $out[] = (string) json_encode($value, JSON_PARTIAL_OUTPUT_ON_ERROR);
            }
        });

        return implode(' ', $out);
    }
}
