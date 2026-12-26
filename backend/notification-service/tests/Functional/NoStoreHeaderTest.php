<?php

declare(strict_types=1);

namespace App\Tests\Functional;

/** C24: API responses with user data are never stored in an HTTP cache (also errors). */
final class NoStoreHeaderTest extends NotificationWebTestCase
{
    public function testInboxAndErrorsAreNoStore(): void
    {
        foreach ([[$this->token('user-a'), 200], ['not-a-jwt', 401]] as [$token, $status]) {
            $response = $this->api('GET', '/notification/inbox', $token);
            self::assertSame($status, $response->getStatusCode());
            self::assertStringContainsString('no-store', (string) $response->headers->get('Cache-Control'));
            self::assertSame('no-cache', $response->headers->get('Pragma'));
        }
    }
}
