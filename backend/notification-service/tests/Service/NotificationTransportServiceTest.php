<?php

declare(strict_types=1);

namespace App\Tests\Service;

use App\Service\NotificationTransportService;
use PHPUnit\Framework\TestCase;

/** SEC-07: the log provider never writes message bodies or links, and is refused in prod. */
final class NotificationTransportServiceTest extends TestCase
{
    private string $logFile;
    private string|false $previousLog;

    protected function setUp(): void
    {
        $this->logFile = (string) tempnam(sys_get_temp_dir(), 'notif');
        $this->previousLog = ini_set('error_log', $this->logFile);
    }

    protected function tearDown(): void
    {
        ini_set('error_log', (string) $this->previousLog);
        @unlink($this->logFile);
    }

    private function transport(string $env, string $emailProvider = 'log', string $pushProvider = 'log'): NotificationTransportService
    {
        return new NotificationTransportService($emailProvider, '', '', $pushProvider, '', '', $env);
    }

    public function testLogProviderWritesNoBodyTitleOrLink(): void
    {
        $sent = $this->transport('dev')->sendEmail(
            'jane.doe@example.com',
            'You are invited',
            'Set your password to sign in: http://app.example/set-password/0123456789abcdef0123456789abcdef',
            ['inviteLink' => 'http://app.example/set-password/0123456789abcdef'],
        );

        $logged = (string) file_get_contents($this->logFile);
        self::assertTrue($sent);
        self::assertStringContainsString('notification-email-log', $logged);
        self::assertStringContainsString('j***@example.com', $logged);
        foreach (['http', 'set-password', '0123456789abcdef', 'You are invited', 'jane.doe', 'inviteLink'] as $secret) {
            self::assertStringNotContainsString($secret, $logged);
        }

        $this->transport('dev')->sendPush('user-1234567', 'Title', 'Body http://x.example/token', ['k' => 'v']);
        $logged = (string) file_get_contents($this->logFile);
        self::assertStringNotContainsString('http', $logged);
        self::assertStringNotContainsString('Body', $logged);
    }

    public function testLogProviderIsRefusedInProd(): void
    {
        $transport = $this->transport('prod');

        self::assertFalse($transport->sendEmail('jane@example.com', 'T', 'Body http://secret.example/token'));
        self::assertFalse($transport->sendPush('user-1', 'T', 'Body'));
        $logged = (string) file_get_contents($this->logFile);
        self::assertStringContainsString('not allowed in prod', $logged);
        self::assertStringNotContainsString('secret.example', $logged);
    }

    public function testUnconfiguredProviderStillSucceedsInProd(): void
    {
        self::assertTrue($this->transport('prod', 'none', 'none')->sendEmail('jane@example.com', 'T', 'B'));
    }

    public function testRecipientMasking(): void
    {
        self::assertSame('a***@x.io', NotificationTransportService::maskRecipient('abc@x.io'));
        self::assertSame('user***', NotificationTransportService::maskRecipient('user-1234567'));
        self::assertSame('', NotificationTransportService::maskRecipient(''));
    }
}
