<?php

declare(strict_types=1);

namespace App\Tests\Unit\Geocoding;

use App\Geocoding\TextNormalizer;
use PHPUnit\Framework\TestCase;

final class TextNormalizerTest extends TestCase
{
    public function testRemovesControlBidiAndFormatCharactersAndCollapsesSpace(): void
    {
        self::assertSame(
            'Kraków Rynek Główny',
            TextNormalizer::clean("\u{202E} Krak\u{200B}o\u{0301}w\u{2066}\t\n Rynek\u{00A0}\u{00A0}Główny \u{FEFF}", 200),
        );
    }

    public function testCutsOnCharacterBoundary(): void
    {
        $value = TextNormalizer::clean(str_repeat('ż', 300), 255);

        self::assertSame(255, mb_strlen((string) $value));
        self::assertTrue(mb_check_encoding((string) $value, 'UTF-8'));
    }

    public function testInvalidUtf8IsNull(): void
    {
        self::assertNull(TextNormalizer::clean("\xC3\x28", 10));
        self::assertSame('', TextNormalizer::clean('', 10));
    }

    public function testControlDetection(): void
    {
        self::assertTrue(TextNormalizer::hasControlCharacters("a\nb"));
        self::assertTrue(TextNormalizer::hasControlCharacters("a\u{0085}b"));
        self::assertFalse(TextNormalizer::hasControlCharacters("a\tb"));
        self::assertFalse(TextNormalizer::hasControlCharacters("a\u{202E}b"), 'format characters are removed, not rejected');
        self::assertSame(3, TextNormalizer::countLettersAndDigits('a1-ż!'));
    }
}
