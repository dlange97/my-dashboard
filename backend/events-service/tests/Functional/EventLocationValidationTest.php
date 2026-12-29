<?php

declare(strict_types=1);

namespace App\Tests\Functional;

/** GEO-28 / finding GEO-F4: event location coordinates in range, display_name <= 255 characters, clean text. */
final class EventLocationValidationTest extends EventsWebTestCase
{
    /** @return iterable<string, array{array<string, mixed>, string}> */
    public static function invalidLocations(): iterable
    {
        yield 'lat above 90' => [['lat' => 91, 'lon' => 10], 'location.lat'];
        yield 'lat below -90' => [['lat' => -90.0001, 'lon' => 10], 'location.lat'];
        yield 'lon above 180' => [['lat' => 10, 'lon' => 180.5], 'location.lon'];
        yield 'huge exponent' => [['lat' => '1e308', 'lon' => 10], 'location.lat'];
        yield 'display name too long' => [['display_name' => str_repeat('a', 600)], 'location.display_name'];
        yield 'display name with control' => [['display_name' => "Rynek\u{0007}"], 'location.display_name'];
        yield 'display name not a string' => [['display_name' => ['x']], 'location.display_name'];
    }

    /**
     * @param array<string, mixed> $location
     *
     * @dataProvider invalidLocations
     */
    #[\PHPUnit\Framework\Attributes\DataProvider('invalidLocations')]
    public function testInvalidLocationIs422(array $location, string $path): void
    {
        $response = $this->api('POST', '/events', $this->token(), [
            'title' => 'Loc', 'startAt' => '2099-01-01T10:00:00+00:00', 'location' => $location,
        ]);

        self::assertSame(422, $response->getStatusCode(), (string) $response->getContent());
        self::assertSame($path, $this->json($response)['violations'][0]['propertyPath']);
    }

    public function testValidLocationIsCleanedAndBoundariesAccepted(): void
    {
        $response = $this->api('POST', '/events', $this->token(), [
            'title' => 'Loc', 'startAt' => '2099-01-01T10:00:00+00:00',
            'location' => ['display_name' => "  \u{202E}Rynek  Główny\u{200B} ", 'lat' => -90, 'lon' => 180],
        ]);

        self::assertSame(201, $response->getStatusCode(), (string) $response->getContent());
        $body = $this->json($response);
        self::assertSame('Rynek Główny', $body['location']['display_name'] ?? $body['location']['displayName'] ?? null);
    }
}
