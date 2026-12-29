<?php

declare(strict_types=1);

namespace App\Tests\Tracking;

use App\Tracking\FactParser;
use App\Tracking\TextCleaner;
use App\Tracking\UrlValidator;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

final class TrackingUnitTest extends TestCase
{
    /** @return iterable<array{string}> */
    public static function badUrls(): iterable
    {
        foreach (
            [
            'javascript:alert(1)', 'data:text/html,x', 'http://otodom.pl/a', 'https://user:pw@otodom.pl/a', 'https://otodom.pl:8443/a',
            'https://127.0.0.1/a', 'https://2130706433/a', 'https://0x7f.0.0.1/a', 'https://[::1]/a', 'https://localhost/a',
            'https://intranet/a', 'https://db.internal/a', 'https://otodom.pl/a b', "https://otodom.pl\\@evil.com/", 'https://otodom.pl/' . str_repeat('a', 2100),
            ] as $url
        ) {
            yield [$url];
        }
    }

    #[DataProvider('badUrls')]
    public function testRejectsUnsafeAddresses(string $url): void
    {
        self::assertNull(UrlValidator::normalize($url));
    }

    public function testNormalizesAndShowsIdnAsPunycode(): void
    {
        self::assertSame('https://otodom.pl/a?id=1', UrlValidator::normalize('https://OTODOM.pl/a/?utm_source=x&id=1&fbclid=2#top')['url'] ?? null);
        self::assertStringStartsWith('xn--', UrlValidator::normalize('https://otodóm.pl/a')['host'] ?? '');
        self::assertFalse(UrlValidator::inDomains('evil-otodom.pl', ['otodom.pl']));
        self::assertTrue(UrlValidator::inDomains('www.otodom.pl', ['otodom.pl']));
    }

    public function testFactsAreReadOnlyWhenPresent(): void
    {
        self::assertSame(['price' => 729000.0, 'currency' => 'PLN', 'areaM2' => 58.5, 'rooms' => 3], FactParser::parse('3-pokojowe 58,5 m2 729 000 zł'));
        self::assertSame(['price' => null, 'currency' => null, 'areaM2' => null, 'rooms' => null], FactParser::parse('Mieszkanie, 12 500 zł/m²'));
    }

    public function testWebTextLosesContactsAndControlCharacters(): void
    {
        self::assertSame('Jan … tel …', TextCleaner::fromWeb("Jan jan@x.pl\u{202E} tel 600 100 200", 100));
    }
}
