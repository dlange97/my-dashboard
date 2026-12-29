<?php

declare(strict_types=1);

namespace App\Tests\Functional;

use App\Entity\Instance;
use App\Entity\User;
use App\Live\SubscriberTokenRegistry;
use App\Security\Session\AuthSessionService;
use MyDashboard\Shared\Live\LiveTopic;
use Symfony\Component\HttpFoundation\Response;

/**
 * L2: POST /auth/live/token (SR-L01...SR-L06, SR-L11, SR-L28, D-L13, D-L14) and the topic authorization of the
 * subscriber token: topics come from the auth database, never cross-instance or cross-user.
 */
final class LiveTokenTest extends AuthApiTestCase
{
    private const URI = '/auth/live/token';
    private const MOBILE = ['HTTP_X_CLIENT_TYPE' => 'mobile'];
    private const DESKTOP = ['HTTP_X_CLIENT_TYPE' => 'desktop'];

    protected function setUp(): void
    {
        parent::setUp();
        // Registry (cache.app) and limiter state of earlier tests.
        foreach (['cache.app', 'cache.rate_limiter'] as $pool) {
            if (static::getContainer()->has($pool)) {
                static::getContainer()->get($pool)->clear();
            }
        }
    }

    public function testTokenClientGetsTheTokenInTheBodyOnly(): void
    {
        $userId = $this->member('mob@example.com', ['ROLE_USER']);
        $access = $this->tokenFor('mob@example.com');

        $response = $this->issue(['HTTP_AUTHORIZATION' => 'Bearer ' . $access] + self::MOBILE);

        self::assertSame(200, $response->getStatusCode(), (string) $response->getContent());
        self::assertSame([], $response->headers->getCookies(), 'a token client never gets a cookie (L1P-10)');
        self::assertStringContainsString('no-store', (string) $response->headers->get('Cache-Control'));
        $body = $this->json($response);
        self::assertEqualsCanonicalizing(['hubUrl', 'expiresAt', 'topics', 'token'], array_keys($body));
        self::assertSame('/.well-known/mercure', $body['hubUrl']);
        self::assertMatchesRegularExpression('/\A\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ\z/', $body['expiresAt']);

        [$header, $claims] = $this->decode((string) $body['token']);
        self::assertSame(['alg' => 'ES256', 'typ' => 'at+jwt'], ['alg' => $header['alg'], 'typ' => $header['typ']]);
        self::assertNotEmpty($header['kid']);
        self::assertEqualsCanonicalizing(['iss', 'aud', 'sub', 'iat', 'exp', 'jti', 'authorization_details'], array_keys($claims));
        self::assertSame('https://auth.mydashboard.test', $claims['iss']);
        self::assertSame('https://app.mydashboard.test/.well-known/mercure', $claims['aud']);
        self::assertSame($userId, $claims['sub']);
        self::assertSame(600, $claims['exp'] - $claims['iat']);
        self::assertCount(1, $claims['authorization_details']);
        $detail = $claims['authorization_details'][0];
        self::assertSame('https://mercure.rocks/authorization-detail', $detail['type']);
        self::assertSame(['subscribe'], $detail['actions']);

        $topics = array_column($detail['topics'], 'match');
        self::assertSame($body['topics'], $topics);
        self::assertSame(['/u/' . $userId, '/i/' . $this->instanceId() . '/u/' . $userId], $topics);
        foreach ($detail['topics'] as $topic) {
            self::assertSame(['match'], array_keys($topic), 'exact match only, no match_type / urlpattern');
        }
        self::assertStringNotContainsString('mob@example.com', (string) json_encode($claims));
        self::assertTrue($this->verify((string) $body['token']), 'signed with the subscriber key');
    }

    public function testDesktopIsATokenClientToo(): void
    {
        $this->member('desk@example.com', ['ROLE_USER']);
        $access = $this->tokenFor('desk@example.com');

        $response = $this->issue(['HTTP_AUTHORIZATION' => 'Bearer ' . $access] + self::DESKTOP);

        self::assertSame(200, $response->getStatusCode());
        self::assertArrayHasKey('token', $this->json($response));
        self::assertSame([], $response->headers->getCookies());
    }

    public function testTopicsNeverCrossInstancesOrUsers(): void
    {
        $other = $this->createInstance('beta');
        $aliceId = $this->member('alice@example.com', ['ROLE_ADMIN']);
        $bobId = $this->member('bob@example.com', ['ROLE_ADMIN'], $other);

        $alice = $this->topicsOf('alice@example.com');
        $bob = $this->topicsOf('bob@example.com');

        $a = $this->instanceId();
        $b = (string) $other->getId();
        self::assertSame([
            '/u/' . $aliceId,
            '/i/' . $a . '/u/' . $aliceId,
            '/i/' . $a . '/perm/users.view',
        ], $alice);
        foreach ($alice as $topic) {
            self::assertTrue(LiveTopic::isValid($topic), $topic);
            self::assertStringNotContainsString($b, $topic, 'cross-instance');
            self::assertStringNotContainsString($bobId, $topic, 'cross-user');
        }
        foreach ($bob as $topic) {
            self::assertStringNotContainsString($a, $topic, 'cross-instance');
            self::assertStringNotContainsString($aliceId, $topic, 'cross-user');
        }
    }

    public function testPermissionTopicsFollowTheCurrentRole(): void
    {
        $this->member('user@example.com', ['ROLE_USER']);
        $this->member('manager@example.com', ['ROLE_MANAGER']);
        $this->member('editor@example.com', ['ROLE_EDITOR']);

        self::assertSame([], $this->permTopics($this->topicsOf('user@example.com')));
        self::assertSame([], $this->permTopics($this->topicsOf('editor@example.com')));
        // ROLE_MANAGER has users.view.
        self::assertSame(['users.view'], $this->permTopics($this->topicsOf('manager@example.com')));
    }

    public function testAllInstancesOfTheUserAreCovered(): void
    {
        $second = $this->createInstance('gamma');
        $userId = $this->member('multi@example.com', ['ROLE_USER']);
        $user = $this->em()->getRepository(User::class)->find($userId);
        self::assertInstanceOf(User::class, $user);
        $user->addInstance($this->em()->find(Instance::class, $second->getId()) ?? $second);
        $this->em()->flush();

        $topics = $this->topicsOf('multi@example.com');

        self::assertContains('/i/' . $this->instanceId() . '/u/' . $userId, $topics);
        self::assertContains('/i/' . $second->getId() . '/u/' . $userId, $topics);
    }

    public function testRemovedMembershipIsGoneFromTheNextToken(): void
    {
        $second = $this->createInstance('delta');
        $userId = $this->member('leaver@example.com', ['ROLE_USER']);
        $user = $this->em()->getRepository(User::class)->find($userId);
        self::assertInstanceOf(User::class, $user);
        $user->addInstance($this->em()->find(Instance::class, $second->getId()) ?? $second);
        $this->em()->flush();
        self::assertContains('/i/' . $second->getId() . '/u/' . $userId, $this->topicsOf('leaver@example.com'));

        // SR-L11: taken out of the instance; the next token has no topic of it.
        $user = $this->em()->getRepository(User::class)->find($userId);
        self::assertInstanceOf(User::class, $user);
        foreach ($user->getInstances() as $instance) {
            if ($instance->getId() === $second->getId()) {
                $user->removeInstance($instance);
            }
        }
        $this->em()->flush();

        foreach ($this->topicsOf('leaver@example.com') as $topic) {
            self::assertStringNotContainsString((string) $second->getId(), $topic);
        }
    }

    public function testWebSameOriginGetsTheCookieAndNoTokenInTheBody(): void
    {
        $this->member('web@example.com', ['ROLE_USER']);
        $this->login('web@example.com');

        $response = $this->issue(self::SAME_ORIGIN);

        self::assertSame(200, $response->getStatusCode(), (string) $response->getContent());
        $body = $this->json($response);
        self::assertArrayNotHasKey('token', $body);
        self::assertEqualsCanonicalizing(['hubUrl', 'expiresAt', 'topics'], array_keys($body));

        $cookie = $this->cookie($response, AuthSessionService::LIVE_COOKIE_INSECURE, '/');
        self::assertNotNull($cookie, 'test env = the dev cookie name (U-3)');
        self::assertTrue($cookie->isHttpOnly());
        self::assertSame('strict', $cookie->getSameSite());
        self::assertNull($cookie->getDomain(), 'host-only');
        self::assertFalse($cookie->isSecure(), 'dev/test: no Secure (http://*.mydashboard.local)');
        self::assertEqualsWithDelta(600, $cookie->getMaxAge(), 2);
        self::assertTrue($this->verify((string) $cookie->getValue()));
        self::assertCount(1, $response->headers->getCookies(), 'only the hub cookie');
    }

    public function testWebCrossSiteGetsNoCookie(): void
    {
        $this->member('csrf@example.com', ['ROLE_USER']);
        $this->login('csrf@example.com');

        foreach ([['HTTP_SEC_FETCH_SITE' => 'cross-site'], ['HTTP_SEC_FETCH_SITE' => 'same-site'], [], ['HTTP_ORIGIN' => 'https://evil.example']] as $server) {
            $response = $this->issue($server);
            self::assertSame(403, $response->getStatusCode(), json_encode($server) ?: '');
            self::assertSame('origin_not_allowed', $this->json($response)['code']);
            self::assertSame([], $response->headers->getCookies());
        }
    }

    public function testTokenClientRidingOnTheWebCookieIsRefused(): void
    {
        $this->member('xss@example.com', ['ROLE_USER']);
        $this->login('xss@example.com');

        // The client's cookie jar holds the web jwt_token: a script adding X-Client-Type must not get a body token.
        $response = $this->issue(self::MOBILE + self::SAME_ORIGIN);

        self::assertSame(401, $response->getStatusCode());
        self::assertSame('bearer_required', $this->json($response)['code']);
        self::assertArrayNotHasKey('token', $this->json($response));
        self::assertSame([], $response->headers->getCookies());
    }

    public function testAnonymousAndInactiveGetNoToken(): void
    {
        $anonymous = $this->issue(self::MOBILE);
        self::assertSame(401, $anonymous->getStatusCode());

        $userId = $this->member('gone@example.com', ['ROLE_USER']);
        $access = $this->tokenFor('gone@example.com');
        $user = $this->em()->getRepository(User::class)->find($userId);
        self::assertInstanceOf(User::class, $user);
        $user->setStatus(User::STATUS_INACTIVE);
        $this->em()->flush();

        $response = $this->issue(['HTTP_AUTHORIZATION' => 'Bearer ' . $access] + self::MOBILE);

        self::assertSame(401, $response->getStatusCode());
        self::assertArrayNotHasKey('token', $this->json($response));
    }

    public function testValidTokensAreCappedThenTheRateLimit(): void
    {
        $userId = $this->member('greedy@example.com', ['ROLE_USER']);
        $server = ['HTTP_AUTHORIZATION' => 'Bearer ' . $this->tokenFor('greedy@example.com')] + self::MOBILE;

        // Fill all slots but one directly: the rate limiter (10/min) would stop the requests long before the cap.
        $registry = static::getContainer()->get(SubscriberTokenRegistry::class);
        self::assertInstanceOf(SubscriberTokenRegistry::class, $registry);
        $now = time();
        for ($i = 1; $i < SubscriberTokenRegistry::MAX_VALID; ++$i) {
            self::assertNull($registry->reserve((string) $userId, 'held-' . $i, $now + 600, $now), 'slot ' . $i);
        }
        self::assertSame(200, $this->issue($server)->getStatusCode(), 'the last free slot');
        // D-L14: beyond MAX_VALID further tokens are refused (the hub limit counts per raw token, P4b).
        for ($i = 2; $i <= 10; ++$i) {
            $refused = $this->issue($server);
            self::assertSame(429, $refused->getStatusCode());
            self::assertSame('live_token_limit', $this->json($refused)['code']);
            self::assertGreaterThan(0, (int) $refused->headers->get('Retry-After'));
            self::assertArrayNotHasKey('token', $this->json($refused));
        }
        // SR-L06: 10 per minute per user, burst 10.
        $limited = $this->issue($server);
        self::assertSame(429, $limited->getStatusCode());
        self::assertSame('rate_limited', $this->json($limited)['code']);
        self::assertGreaterThan(0, (int) $limited->headers->get('Retry-After'));
    }

    public function testLogoutClearsTheHubCookie(): void
    {
        $this->member('bye@example.com', ['ROLE_USER']);
        $this->login('bye@example.com');
        self::assertSame(200, $this->issue(self::SAME_ORIGIN)->getStatusCode());

        $logout = $this->postJson('/auth/logout', null, self::SAME_ORIGIN);

        $cleared = $this->cookie($logout, AuthSessionService::LIVE_COOKIE_INSECURE, '/');
        self::assertNotNull($cleared, 'SR-L28 / SR-L35: logout clears the hub cookie');
        self::assertTrue($cleared->isCleared());
    }

    /** @param array<string, string> $server */
    private function issue(array $server): Response
    {
        return $this->postJson(self::URI, null, $server);
    }

    /** @return list<string> */
    private function topicsOf(string $email): array
    {
        $response = $this->issue(['HTTP_AUTHORIZATION' => 'Bearer ' . $this->tokenFor($email)] + self::MOBILE);
        self::assertSame(200, $response->getStatusCode(), (string) $response->getContent());
        [, $claims] = $this->decode((string) $this->json($response)['token']);

        return array_column($claims['authorization_details'][0]['topics'], 'match');
    }

    /**
     * @param list<string> $topics
     *
     * @return list<string>
     */
    private function permTopics(array $topics): array
    {
        $perms = [];
        foreach ($topics as $topic) {
            if (preg_match('~/perm/(.+)\z~', $topic, $m) === 1) {
                $perms[] = $m[1];
            }
        }

        return $perms;
    }

    /** @return array{0: array<string, mixed>, 1: array<string, mixed>} */
    private function decode(string $jwt): array
    {
        $parts = explode('.', $jwt);
        self::assertCount(3, $parts);
        $decode = static fn (string $part): array => (array) json_decode((string) base64_decode(strtr($part, '-_', '+/'), true), true, 512, JSON_THROW_ON_ERROR);

        return [$decode($parts[0]), $decode($parts[1])];
    }

    /** ES256 check against the test public key (raw r||s -> DER for openssl_verify). */
    private function verify(string $jwt): bool
    {
        [$h, $p, $s] = explode('.', $jwt);
        $raw = (string) base64_decode(strtr($s, '-_', '+/'), true);
        self::assertSame(64, strlen($raw));
        $int = static function (string $bytes): string {
            $bytes = ltrim($bytes, "\0");
            if ($bytes === '' || ord($bytes[0]) & 0x80) {
                $bytes = "\0" . $bytes;
            }

            return "\x02" . chr(strlen($bytes)) . $bytes;
        };
        $seq = $int(substr($raw, 0, 32)) . $int(substr($raw, 32));
        $der = "\x30" . chr(strlen($seq)) . $seq;
        $public = (string) file_get_contents(dirname(__DIR__, 2) . '/var/mercure-test/subscriber.pub');

        return openssl_verify($h . '.' . $p, $der, $public, OPENSSL_ALGO_SHA256) === 1;
    }
}
