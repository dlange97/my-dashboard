<?php

declare(strict_types=1);

namespace App\Tests\Functional;

/** C24 / F-6: API responses with user data are never stored in an HTTP cache (also errors). */
final class NoStoreHeaderTest extends DashboardWebTestCase
{
    public function testDataAndErrorResponsesAreNoStore(): void
    {
        $cases = [
            ['GET', '/dashboard/notes', $this->token('user-a'), 200],
            ['GET', '/dashboard/shopping-lists', $this->token('user-a'), 200],
            ['GET', '/dashboard/todos', $this->token('user-a', permissions: []), 403],
            ['GET', '/dashboard/notes', 'not-a-jwt', 401],
            ['GET', '/dashboard/shopping-lists/999999', $this->token('user-a'), 404],
        ];
        foreach ($cases as [$method, $uri, $token, $status]) {
            $response = $this->api($method, $uri, $token);
            self::assertSame($status, $response->getStatusCode(), $uri . ' ' . $response->getContent());
            self::assertStringContainsString('no-store', (string) $response->headers->get('Cache-Control'), $uri);
            self::assertStringNotContainsString('public', (string) $response->headers->get('Cache-Control'), $uri);
            self::assertSame('no-cache', $response->headers->get('Pragma'), $uri);
        }
    }

    public function testHealthIsNoStore(): void
    {
        $this->client->request('GET', '/dashboard/health');

        self::assertSame(200, $this->client->getResponse()->getStatusCode());
        self::assertStringContainsString('no-store', (string) $this->client->getResponse()->headers->get('Cache-Control'));
    }
}
