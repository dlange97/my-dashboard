<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Live\Publisher;

/**
 * ext-curl client of the hub (SR-L13): 1 s connect, 2 s total, no redirects, no proxy, http(s) only.
 * Every update is private (SR-L08): there is no way to publish a public one. The JWT never reaches a log or an
 * exception message.
 */
final readonly class CurlHubClient implements HubClient
{
    public function __construct(
        private string $hubUrl,
        private PublisherToken $token,
    ) {
    }

    public function publish(array $topics, string $data, string $id): void
    {
        if ($topics === []) {
            return;
        }
        $parts = [];
        foreach ($topics as $topic) {
            $parts[] = 'topic=' . rawurlencode($topic);
        }
        $parts[] = 'data=' . rawurlencode($data);
        $parts[] = 'id=' . rawurlencode($id);
        $parts[] = 'private=on';

        $curl = curl_init();
        curl_setopt_array($curl, [
            CURLOPT_URL => $this->hubUrl,
            CURLOPT_POST => true,
            CURLOPT_POSTFIELDS => implode('&', $parts),
            CURLOPT_HTTPHEADER => [
                'Authorization: Bearer ' . $this->token->get(),
                'Content-Type: application/x-www-form-urlencoded',
            ],
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_CONNECTTIMEOUT_MS => 1000,
            CURLOPT_TIMEOUT_MS => 2000,
            CURLOPT_FOLLOWLOCATION => false,
            CURLOPT_PROTOCOLS => CURLPROTO_HTTP | CURLPROTO_HTTPS,
            CURLOPT_PROXY => '',
            CURLOPT_NOPROXY => '*',
        ]);
        $body = curl_exec($curl);
        $status = (int) curl_getinfo($curl, CURLINFO_RESPONSE_CODE);
        $errno = curl_errno($curl);
        curl_close($curl);

        if ($body === false || $errno !== 0) {
            throw new HubPublishException(sprintf('Hub not reachable (curl error %d).', $errno));
        }
        if ($status !== 200) {
            throw new HubPublishException(sprintf('Hub refused the update (HTTP %d).', $status));
        }
    }
}
