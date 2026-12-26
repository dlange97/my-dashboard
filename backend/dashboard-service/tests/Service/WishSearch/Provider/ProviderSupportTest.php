<?php

declare(strict_types=1);

namespace App\Tests\Service\WishSearch\Provider;

use App\Service\NotificationGateway;
use App\Service\WishSearch\Provider\AnthropicSearchProvider;
use App\Service\WishSearch\Provider\BedrockSearchProvider;
use App\Service\WishSearch\Provider\Support\AwsSignatureV4;
use App\Service\WishSearch\Provider\Support\JsonResultExtractor;
use App\Service\WishSearch\WishSearchRequest;
use MyDashboard\Shared\Message\ResourceShared;
use PHPUnit\Framework\TestCase;
use Psr\Log\NullLogger;
use Symfony\Component\Messenger\Envelope;
use Symfony\Component\Messenger\Exception\TransportException;
use Symfony\Component\Messenger\MessageBusInterface;

final class ProviderSupportTest extends TestCase
{
    public function testExtractorHandlesFencesWrappersAndGarbage(): void
    {
        $extractor = new JsonResultExtractor();

        self::assertSame([], $extractor->extractItems(''));
        self::assertSame([], $extractor->extractItems('no json here'));
        self::assertSame([['a' => 1]], $extractor->extractItems("```json\n{\"items\":[{\"a\":1}]}\n```"));
        self::assertSame([['b' => 2]], $extractor->extractItems('{"results":[{"b":2}]}'));
        self::assertSame([['c' => 3]], $extractor->extractItems('Here you go: [{"c":3}]'));
    }

    public function testAwsSignatureProducesAuthorizationHeader(): void
    {
        $headers = (new AwsSignatureV4())->signedHeaders(
            'eu-central-1',
            'bedrock',
            'AKIDEXAMPLE',
            'secret',
            'bedrock-runtime.eu-central-1.amazonaws.com',
            '/model/x/invoke',
            '{}',
            'session',
        );

        $joined = implode("\n", $headers);
        self::assertStringContainsString('Authorization: AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/', $joined);
        self::assertStringContainsString('/eu-central-1/bedrock/aws4_request', $joined);
        self::assertStringContainsString('x-amz-security-token: session', strtolower($joined));
    }

    public function testProvidersReportConfiguration(): void
    {
        $logger    = new NullLogger();
        $extractor = new JsonResultExtractor();

        $anthropic = new AnthropicSearchProvider('', '', 'm', $extractor, $logger);
        self::assertSame('anthropic', $anthropic->name());
        self::assertFalse($anthropic->isConfigured());

        $bedrock = new BedrockSearchProvider('eu-central-1', 'id', 'secret', '', 'm', $extractor, new AwsSignatureV4(), $logger);
        self::assertSame('bedrock', $bedrock->name());
        self::assertTrue($bedrock->isConfigured());
    }

    public function testAnthropicReturnsNoItemsWhenTheApiIsUnreachable(): void
    {
        $provider = new AnthropicSearchProvider('key', 'http://127.0.0.1:1/v1/messages', 'm', new JsonResultExtractor(), new NullLogger());
        $request  = new WishSearchRequest('t', 'Topic', 'Find', [], [['key' => 'title', 'label' => 'Title']], 3, '');

        self::assertSame([], $provider->search($request));
    }

    public function testNotificationGatewayPublishesAndFailsSoftly(): void
    {
        $bus = $this->createMock(MessageBusInterface::class);
        $bus->expects($this->once())->method('dispatch')
            ->with($this->callback(static fn(ResourceShared $e): bool => $e->resourceId === '7' && $e->instanceId === 'i-1'))
            ->willReturnCallback(static fn(object $m): Envelope => new Envelope($m));
        self::assertTrue((new NotificationGateway($bus, new NullLogger()))->notifyResourceShared('note', '7', 'n', 'u2', 'u1', 'i-1'));

        $broken = $this->createMock(MessageBusInterface::class);
        $broken->method('dispatch')->willThrowException(new TransportException('broker down'));
        self::assertFalse((new NotificationGateway($broken, new NullLogger()))->notifyResourceShared('note', '7', 'n', 'u2', 'u1', null));
    }
}
