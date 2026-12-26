<?php

declare(strict_types=1);

namespace App\Tests\Messenger;

use MyDashboard\Shared\Messenger\AllowListedMessageSerializer;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Yaml\Yaml;

/**
 * SEC-10: every Messenger transport of this service (AMQP and failure transport) uses the JSON allow-list
 * serializer, never the native PHP one (unserialize). Guards against a new transport added without it.
 */
final class MessengerSerializerConfigTest extends TestCase
{
    public function testEveryTransportUsesTheAllowListedJsonSerializer(): void
    {
        $config = Yaml::parseFile(\dirname(__DIR__, 2) . '/config/packages/messenger.yaml');

        $transports = $config['framework']['messenger']['transports'] ?? [];
        self::assertNotSame([], $transports);

        foreach ($transports as $name => $transport) {
            self::assertIsArray($transport, \sprintf('Transport "%s" must be an array with an explicit serializer.', $name));
            self::assertSame(AllowListedMessageSerializer::class, $transport['serializer'] ?? null, \sprintf('Transport "%s" has no JSON serializer.', $name));
        }

        $service = $config['services'][AllowListedMessageSerializer::class] ?? null;
        self::assertIsArray($service);
        self::assertNotSame([], $service['arguments']['$allowedMessages'] ?? []);
        self::assertSame('%env(bool:MESSENGER_ACCEPT_LEGACY_PHP)%', $service['arguments']['$acceptLegacyPhp']);
        self::assertSame('0', $config['parameters']['env(MESSENGER_ACCEPT_LEGACY_PHP)'], 'Legacy PHP reading must be off by default.');
    }
}
