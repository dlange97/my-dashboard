<?php

declare(strict_types=1);

namespace App\Service;

class NotificationTransportService
{
    public function __construct(
        private readonly string $emailProvider,
        private readonly string $emailApiUrl,
        private readonly string $emailApiKey,
        private readonly string $pushProvider,
        private readonly string $pushApiUrl,
        private readonly string $pushApiKey,
        private readonly string $environment = 'prod',
    ) {
    }

    /** @param array<string, mixed> $payload */
    public function sendEmail(string $recipientEmail, string $title, string $body, array $payload = []): bool
    {
        return match ($this->provider($this->emailProvider, 'email')) {
            'webhook' => $this->sendWebhook($this->emailApiUrl, $this->emailApiKey, [
                'channel' => 'email',
                'recipientEmail' => $recipientEmail,
                'title' => $title,
                'body' => $body,
                'payload' => $payload,
            ]),
            'log' => $this->logOnly('email', [
                'recipientEmail' => $recipientEmail,
                'title' => $title,
                'body' => $body,
                'payload' => $payload,
            ]),
            'refused' => false,
            default => true,
        };
    }

    /** @param array<string, mixed> $payload */
    public function sendPush(string $recipientUserId, string $title, string $body, array $payload = []): bool
    {
        return match ($this->provider($this->pushProvider, 'push')) {
            'webhook' => $this->sendWebhook($this->pushApiUrl, $this->pushApiKey, [
                'channel' => 'push',
                'recipientUserId' => $recipientUserId,
                'title' => $title,
                'body' => $body,
                'payload' => $payload,
            ]),
            'log' => $this->logOnly('push', [
                'recipientUserId' => $recipientUserId,
                'title' => $title,
                'body' => $body,
                'payload' => $payload,
            ]),
            'refused' => false,
            default => true,
        };
    }

    /** @param array<string, mixed> $payload */
    private function sendWebhook(string $url, string $apiKey, array $payload): bool
    {
        $targetUrl = trim($url);
        if ($targetUrl === '') {
            return false;
        }

        try {
            $jsonPayload = json_encode($payload, JSON_THROW_ON_ERROR);
            $ch = curl_init($targetUrl);
            if ($ch === false) {
                return false;
            }

            $headers = ['Content-Type: application/json'];
            if (trim($apiKey) !== '') {
                $headers[] = 'X-Provider-Key: ' . $apiKey;
            }

            curl_setopt_array($ch, [
                CURLOPT_CUSTOMREQUEST => 'POST',
                CURLOPT_POSTFIELDS => $jsonPayload,
                CURLOPT_HTTPHEADER => $headers,
                CURLOPT_RETURNTRANSFER => true,
                CURLOPT_TIMEOUT => 3,
            ]);

            curl_exec($ch);
            $statusCode = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
            curl_close($ch);

            return $statusCode >= 200 && $statusCode < 300;
        } catch (\Throwable) {
            return false;
        }
    }

    /**
     * SEC-07: the `log` provider is a development aid. In prod it is refused (the message is NOT
     * delivered and returns false): bodies carry one-time links (invitations), which must never
     * land in container logs or log aggregators.
     */
    private function provider(string $configured, string $channel): string
    {
        $provider = strtolower(trim($configured));
        if ($provider === 'log' && $this->environment === 'prod') {
            error_log(sprintf(
                '[notification-%s-log] The "log" provider is not allowed in prod; configure a real provider. Message not sent.',
                $channel,
            ));

            return 'refused';
        }

        return $provider;
    }

    /**
     * SEC-07: logs only the channel, a masked recipient and a short fingerprint of the message
     * (no title, body or payload: they contain invitation/set-password links and personal data).
     *
     * @param array<string, mixed> $payload
     */
    private function logOnly(string $channel, array $payload): bool
    {
        try {
            $recipient = (string) ($payload['recipientEmail'] ?? $payload['recipientUserId'] ?? '');
            $entry = [
                'channel' => $channel,
                'recipient' => self::maskRecipient($recipient),
                'messageId' => substr(hash('sha256', ($payload['title'] ?? '') . '|' . ($payload['body'] ?? '')), 0, 12),
            ];
            error_log('[notification-' . $channel . '-log] ' . json_encode($entry, JSON_THROW_ON_ERROR));
        } catch (\Throwable) {
            return false;
        }

        return true;
    }

    public static function maskRecipient(string $recipient): string
    {
        $at = strpos($recipient, '@');
        if ($at === false) {
            return $recipient === '' ? '' : substr($recipient, 0, 4) . '***';
        }

        return substr($recipient, 0, min(1, $at)) . '***' . substr($recipient, $at);
    }
}
