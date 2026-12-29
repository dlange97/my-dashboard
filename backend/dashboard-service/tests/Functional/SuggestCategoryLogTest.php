<?php

declare(strict_types=1);

namespace App\Tests\Functional;

use Monolog\Handler\TestHandler;
use Monolog\Logger;

/**
 * SR-13 / T16: product names and categories never reach the application logs or the rate-limit log, on the
 * success, validation-error and rate-limit paths. A unique sentinel stands in for a product name.
 */
final class SuggestCategoryLogTest extends DashboardWebTestCase
{
    private const URI = '/dashboard/shopping-lists/suggest-category';

    public function testSentinelNeverAppearsInLogs(): void
    {
        $this->client->disableReboot(); // keep the container (and the handlers pushed below) alive across requests

        $handler = new TestHandler();
        foreach (['logger', 'monolog.logger.security', 'monolog.logger.request', 'monolog.logger.php'] as $id) {
            $logger = static::getContainer()->has($id) ? static::getContainer()->get($id) : null;
            if ($logger instanceof Logger) {
                $logger->pushHandler($handler);
            }
        }

        // Negative control: the harness does see a record that carries a marker.
        $control = 'CONTROL-' . bin2hex(random_bytes(6));
        static::getContainer()->get('logger')->warning($control);
        self::assertTrue($handler->hasWarningThatContains($control), 'the test handler is attached to the application logger');

        $logFile = static::getContainer()->getParameter('kernel.logs_dir') . '/test.log';
        $offset = is_file($logFile) ? (int) filesize($logFile) : 0;

        $sentinel = 'SENTINEL-' . bin2hex(random_bytes(10));
        $user = 'logs-' . bin2hex(random_bytes(5));
        $token = $this->token($user);

        // 200: a sentinel that is also a (nonsense) product name.
        self::assertSame(200, $this->api('POST', self::URI, $token, ['name' => $sentinel])->getStatusCode());
        // 422: invalid input carrying the sentinel (control character), a wrong type and an oversized value.
        self::assertSame(422, $this->api('POST', self::URI, $token, ['name' => $sentinel . "\u{0000}"])->getStatusCode());
        self::assertSame(422, $this->api('POST', self::URI, $token, ['name' => str_repeat($sentinel, 20)])->getStatusCode());
        self::assertSame(422, $this->api('POST', self::URI, $token, ['name' => [$sentinel]])->getStatusCode());
        // Writes with the sentinel as product name and as (invalid) category.
        self::assertSame(422, $this->api('POST', '/dashboard/shopping-lists', $token, ['name' => 'L', 'products' => [['name' => $sentinel, 'category' => $sentinel]]])->getStatusCode());
        self::assertSame(422, $this->api('POST', '/dashboard/shopping-lists', $token, ['name' => 'L', 'categoryOrder' => [$sentinel]])->getStatusCode());
        // 429: exhaust the per-user bucket, the last request carries the sentinel.
        for ($i = 0; $i < 60; ++$i) {
            $this->api('POST', self::URI, $token, ['name' => 'mleko']);
        }
        self::assertSame(429, $this->api('POST', self::URI, $token, ['name' => $sentinel])->getStatusCode());

        foreach ($handler->getRecords() as $record) {
            $dump = json_encode([(string) $record->message, $record->context, $record->extra], JSON_PARTIAL_OUTPUT_ON_ERROR | JSON_INVALID_UTF8_SUBSTITUTE);
            self::assertStringNotContainsString($sentinel, (string) $dump, 'application log record: ' . $record->message);
        }

        clearstatcache();
        if (is_file($logFile)) {
            $written = (string) file_get_contents($logFile, false, null, $offset);
            self::assertStringNotContainsString($sentinel, $written, 'var/log/test.log');
        }

        $rateLog = json_encode($this->em()->getConnection()->fetchAllAssociative('SELECT * FROM rate_limit_log'), JSON_THROW_ON_ERROR);
        self::assertStringNotContainsString($sentinel, $rateLog, 'rate_limit_log');
    }

    /** SR-13a: the name travels in a POST body, and the gateway log formats never log bodies or query strings of it. */
    public function testGatewayConfigurationDoesNotLogRequestBodies(): void
    {
        $dir = __DIR__ . '/../../../../docker/nginx';
        $files = array_filter([$dir . '/default.conf', $dir . '/prod.conf'], 'is_file');
        if ($files === []) {
            self::markTestSkipped('docker/nginx is not mounted in this environment (checked in CI).');
        }

        foreach ($files as $file) {
            $config = (string) file_get_contents($file);
            self::assertDoesNotMatchRegularExpression('/\$request_body|\$request_body_file|\$echo_request_body/', $config, basename($file));
            self::assertDoesNotMatchRegularExpression('/log_format[^;]*\$(args|query_string)\b/s', $config, basename($file) . ': no separate query-string logging');
        }
    }
}
