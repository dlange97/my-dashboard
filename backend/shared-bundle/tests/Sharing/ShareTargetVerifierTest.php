<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Tests\Sharing;

use Lexik\Bundle\JWTAuthenticationBundle\TokenExtractor\AuthorizationHeaderTokenExtractor;
use MyDashboard\Shared\Http\ProblemHttpException;
use MyDashboard\Shared\RequestId\RequestIdStorage;
use MyDashboard\Shared\Sharing\ShareTargetVerifier;
use PHPUnit\Framework\TestCase;
use Psr\Log\NullLogger;
use Symfony\Component\HttpClient\Exception\TransportException;
use Symfony\Component\HttpClient\MockHttpClient;
use Symfony\Component\HttpClient\Response\MockResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\RequestStack;

final class ShareTargetVerifierTest extends TestCase
{
    private const INSTANCE = '11111111-1111-4111-8111-111111111111';

    /** @var list<array{method: string, url: string, headers: list<string>}> */
    private array $calls = [];

    /** @param MockResponse|\Closure(): never $answer */
    private function verifier(MockResponse|\Closure $answer, ?string $authorization = 'Bearer caller.jwt'): ShareTargetVerifier
    {
        $client = new MockHttpClient(function (string $method, string $url, array $options) use ($answer): MockResponse {
            /** @var array{headers?: list<string>} $options */
            $this->calls[] = ['method' => $method, 'url' => $url, 'headers' => $options['headers'] ?? []];

            return $answer instanceof \Closure ? $answer() : $answer;
        }, 'http://gateway:8081');

        $stack = new RequestStack();
        $stack->push(new Request(server: $authorization === null ? [] : ['HTTP_AUTHORIZATION' => $authorization]));
        $ids = new RequestIdStorage();
        $ids->set('req-1');

        return new ShareTargetVerifier($client, new AuthorizationHeaderTokenExtractor('Bearer', 'Authorization'), $stack, new NullLogger(), $ids);
    }

    private static function json(mixed $body, int $status = 200): MockResponse
    {
        return new MockResponse(json_encode($body, JSON_THROW_ON_ERROR), ['http_code' => $status]);
    }

    private function expectProblem(int $status, string $code, callable $call): void
    {
        try {
            $call();
            self::fail('ProblemHttpException expected');
        } catch (ProblemHttpException $e) {
            self::assertSame($status, $e->getStatusCode());
            self::assertSame($code, $e->problemCode);
        }
    }

    public function testActiveMemberPassesAndTheCallerContextIsForwarded(): void
    {
        self::assertNull($this->verifier(self::json(['exists' => true]))->assertCanReceive('user-b', self::INSTANCE));

        self::assertCount(1, $this->calls);
        self::assertSame('GET', $this->calls[0]['method']);
        self::assertSame('http://gateway:8081/auth/users/exists/user-b', $this->calls[0]['url']);
        $headers = implode("\n", $this->calls[0]['headers']);
        self::assertStringContainsString('Authorization: Bearer caller.jwt', $headers);
        self::assertStringContainsString('X-Instance-Id: ' . self::INSTANCE, $headers);
        self::assertStringContainsString('X-Request-Id: req-1', $headers);
    }

    public function testDisplayNameIsReturnedWhenAuthReportsIt(): void
    {
        self::assertSame('Anna Nowak', $this->verifier(self::json(['exists' => true, 'displayName' => 'Anna Nowak']))->assertCanReceive('user-b', self::INSTANCE));
        self::assertNull($this->verifier(self::json(['exists' => true, 'displayName' => 42]))->assertCanReceive('user-b', self::INSTANCE));
    }

    public function testUnknownInactiveAndForeignUsersGetTheSameAnswer(): void
    {
        // auth-service answers `false` for all three; the verifier cannot (and must not) tell them apart.
        $this->expectProblem(422, ShareTargetVerifier::CODE_INVALID, fn () => $this->verifier(self::json(['exists' => false]))->assertCanReceive('ghost', self::INSTANCE));
    }

    public function testMalformedIdOrMissingInstanceIsInvalidWithoutACall(): void
    {
        foreach (['', 'a/b', '../x', str_repeat('a', 65), "user-b\n"] as $id) {
            $this->expectProblem(422, ShareTargetVerifier::CODE_INVALID, fn () => $this->verifier(self::json(['exists' => true]))->assertCanReceive($id, self::INSTANCE));
        }
        $this->expectProblem(422, ShareTargetVerifier::CODE_INVALID, fn () => $this->verifier(self::json(['exists' => true]))->assertCanReceive('user-b', null));
        $this->expectProblem(422, ShareTargetVerifier::CODE_INVALID, fn () => $this->verifier(self::json(['exists' => true]))->assertCanReceive('user-b', ''));

        self::assertSame([], $this->calls);
    }

    /** Fail closed: no definite answer is never a grant. */
    public function testAuthFailuresAre503(): void
    {
        $answers = [
            'network'    => static fn (): never => throw new TransportException('connection refused'),
            '500'        => self::json(['exists' => true], 500),
            '401'        => self::json(['exists' => true], 401),
            '429'        => self::json(['exists' => true], 429),
            'redirect'   => new MockResponse('', ['http_code' => 301, 'response_headers' => ['Location: https://elsewhere/']]),
            'not json'   => new MockResponse('<html>', ['http_code' => 200]),
            'no field'   => self::json(['ok' => true]),
            'not a bool' => self::json(['exists' => 'yes']),
        ];
        foreach ($answers as $key => $answer) {
            $name = (string) $key;
            try {
                $this->verifier($answer)->assertCanReceive('user-b', self::INSTANCE);
                self::fail($name . ': ProblemHttpException expected');
            } catch (ProblemHttpException $e) {
                self::assertSame(503, $e->getStatusCode(), $name);
                self::assertSame(ShareTargetVerifier::CODE_AUTH_UNAVAILABLE, $e->problemCode, $name);
                self::assertSame('5', $e->getHeaders()['Retry-After'] ?? null, $name);
            }
        }
    }

    public function testNoCallerTokenIs503WithoutACall(): void
    {
        $this->expectProblem(503, ShareTargetVerifier::CODE_AUTH_UNAVAILABLE, fn () => $this->verifier(self::json(['exists' => true]), null)->assertCanReceive('user-b', self::INSTANCE));
        self::assertSame([], $this->calls);
    }
}
