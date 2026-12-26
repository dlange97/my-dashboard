<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Tests\ClientVersion;

use MyDashboard\Shared\ClientVersion\ClientVersion;
use MyDashboard\Shared\ClientVersion\ClientVersionPolicy;
use MyDashboard\Shared\ClientVersion\MinClientVersionSubscriber;
use MyDashboard\Shared\Http\ProblemHttpException;
use PHPUnit\Framework\TestCase;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Event\ResponseEvent;
use Symfony\Component\HttpKernel\HttpKernelInterface;

final class ClientVersionPolicyTest extends TestCase
{
    public function testParsingIsStrict(): void
    {
        self::assertSame('1.4.0', ClientVersion::tryParse('1.4.0')?->toString());
        self::assertSame('0.0.12', ClientVersion::tryParse('0.0.12')?->toString());
        foreach (['', 'v1.4.0', '1.4', '1.4.0.1', '01.4.0', '1.4.0-beta', " 1.4.0", "1.4.0\n", '1234567.0.0', 'a.b.c'] as $bad) {
            self::assertNull(ClientVersion::tryParse($bad), var_export($bad, true));
        }
    }

    public function testComparisonIsNumeric(): void
    {
        $v = static fn (string $s): ClientVersion => ClientVersion::tryParse($s) ?? throw new \LogicException($s);
        self::assertTrue($v('1.9.9')->isOlderThan($v('1.10.0')));
        self::assertTrue($v('1.4.0')->isOlderThan($v('2.0.0')));
        self::assertFalse($v('1.4.0')->isOlderThan($v('1.4.0')));
        self::assertFalse($v('1.4.1')->isOlderThan($v('1.4.0')));
    }

    public function testNoMinimumAcceptsEveryClient(): void
    {
        foreach (['', 'garbage', '1.2'] as $config) {
            $policy = new ClientVersionPolicy($config);
            self::assertNull($policy->minimum());
            $policy->assertSupported(new Request());
        }
        $this->addToAssertionCount(1);
    }

    public function testOldMissingOrMalformedClientVersionIs426(): void
    {
        $policy = new ClientVersionPolicy('1.4.0');
        foreach ([null, '1.3.9', 'x', '1.4'] as $header) {
            $request = new Request(server: $header === null ? [] : ['HTTP_X_CLIENT_VERSION' => $header]);
            try {
                $policy->assertSupported($request);
                self::fail('expected 426 for ' . var_export($header, true));
            } catch (ProblemHttpException $e) {
                self::assertSame(426, $e->getStatusCode());
                $body = json_decode((string) $e->toResponse()->getContent(), true, 8, JSON_THROW_ON_ERROR);
                self::assertSame('client_outdated', $body['code']);
                self::assertSame('1.4.0', $body['minClientVersion']);
                self::assertSame('1.4.0', $e->toResponse()->headers->get('X-Min-Client-Version'));
            }
        }

        foreach (['1.4.0', '1.10.0', '2.0.0'] as $ok) {
            $policy->assertSupported(new Request(server: ['HTTP_X_CLIENT_VERSION' => $ok]));
        }
    }

    public function testSubscriberAnnouncesTheMinimumOnMainResponses(): void
    {
        $kernel = $this->createMock(HttpKernelInterface::class);

        $main = new ResponseEvent($kernel, new Request(), HttpKernelInterface::MAIN_REQUEST, new Response());
        (new MinClientVersionSubscriber(new ClientVersionPolicy('2.1.0')))->onKernelResponse($main);
        self::assertSame('2.1.0', $main->getResponse()->headers->get('X-Min-Client-Version'));

        $sub = new ResponseEvent($kernel, new Request(), HttpKernelInterface::SUB_REQUEST, new Response());
        (new MinClientVersionSubscriber(new ClientVersionPolicy('2.1.0')))->onKernelResponse($sub);
        self::assertFalse($sub->getResponse()->headers->has('X-Min-Client-Version'));

        $none = new ResponseEvent($kernel, new Request(), HttpKernelInterface::MAIN_REQUEST, new Response());
        (new MinClientVersionSubscriber(new ClientVersionPolicy('')))->onKernelResponse($none);
        self::assertFalse($none->getResponse()->headers->has('X-Min-Client-Version'));
    }
}
