<?php

declare(strict_types=1);

namespace App\Tracking;

/** Reads price, area and rooms from a title or a short line. Nothing found = null (never a guess). */
final class FactParser
{
    /** @return array{price: float|null, currency: string|null, areaM2: float|null, rooms: int|null} */
    public static function parse(string $text): array
    {
        $text = str_replace(["\u{00A0}", "\u{202F}"], ' ', $text);
        $facts = ['price' => null, 'currency' => null, 'areaM2' => null, 'rooms' => null];

        // Price per square metre ("12 000 zł/m²") is not the price.
        if (preg_match('/(?<![\p{L}\d,.])(\d{1,3}(?:[ .]\d{3})+|\d{3,9})(?:,\d{2})?\s*(zł|zl|pln|€|eur)(?!\p{L})(?!\s*\/\s*m)/iu', $text, $m) === 1) {
            $facts['price'] = (float) str_replace([' ', '.'], '', $m[1]);
            $facts['currency'] = in_array(mb_strtolower($m[2]), ['€', 'eur'], true) ? 'EUR' : 'PLN';
        }
        if (preg_match('/(?<![\d\/])(\d{1,4}(?:[.,]\d{1,2})?)\s*(?:m²|m2|mkw|m\.kw)(?!\p{L})/iu', $text, $m) === 1) {
            $facts['areaM2'] = (float) str_replace(',', '.', $m[1]);
        }
        if (preg_match('/(?<!\d)([1-9])[\s-]*(?:pok\.|pokoje|pokoi|pokojowe|pok(?!\p{L}))/iu', $text, $m) === 1) {
            $facts['rooms'] = (int) $m[1];
        }

        return $facts;
    }
}
