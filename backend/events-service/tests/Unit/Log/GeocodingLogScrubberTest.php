<?php

declare(strict_types=1);

namespace App\Tests\Unit\Log;

use App\Log\GeocodingLogScrubber;
use Monolog\Level;
use Monolog\LogRecord;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

final class GeocodingLogScrubberTest extends TestCase
{
    /** @return iterable<string, array{string, string}> */
    public static function uris(): iterable
    {
        yield 'canonical' => ['/events/geocode/search?q=SENT', '/events/geocode/search?[redacted]'];
        yield 'reverse' => ['/events/geocode/reverse?lat=50.1&lon=19.9', '/events/geocode/reverse?[redacted]'];
        // G1-S07: non-canonical paths a client may send on purpose (Symfony answers 301/404, the line is logged).
        yield 'trailing slash' => ['/events/geocode/search/?q=SENT', '/events/geocode/search/?[redacted]'];
        yield 'double slash' => ['/events//geocode/search?q=SENT', '/events//geocode/search?[redacted]'];
        yield 'leading double slash' => ['//events/geocode/search?q=SENT', '//events/geocode/search?[redacted]'];
        yield 'encoded path' => ['/events/geocode/se%61rch?q=SENT', '/events/geocode/se%61rch?[redacted]'];
        yield 'absolute url' => ['http://localhost/events/geocode/search?q=SENT&lang=pl', 'http://localhost/events/geocode/search?[redacted]'];
    }

    #[DataProvider('uris')]
    public function testQueryIsCut(string $uri, string $expected): void
    {
        $record = (new GeocodingLogScrubber())(new LogRecord(
            new \DateTimeImmutable(),
            'request',
            Level::Info,
            'Matched route for ' . $uri,
            ['request_uri' => $uri, 'nested' => ['url' => $uri]],
        ));

        self::assertSame('Matched route for ' . $expected, $record->message);
        self::assertSame($expected, $record->context['request_uri']);
        self::assertSame(['url' => $expected], $record->context['nested']);
    }

    public function testOtherRoutesAreUntouched(): void
    {
        $record = new LogRecord(new \DateTimeImmutable(), 'request', Level::Info, 'GET /events/notes?q=keep', ['u' => '/events/notes?q=keep']);

        self::assertSame($record, (new GeocodingLogScrubber())($record));
    }
}
