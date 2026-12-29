<?php

declare(strict_types=1);

namespace App\Tests\Unit\Geocoding;

use App\Geocoding\Nominatim\NominatimResponseMapper;
use App\Tests\Support\NominatimFake;
use PHPUnit\Framework\TestCase;

/** GEO-P09 / GEO-25 on fixtures shaped like Nominatim `jsonv2` answers. */
final class NominatimResponseMapperTest extends TestCase
{
    public function testComposesDisplayNameFromAddressParts(): void
    {
        $results = (new NominatimResponseMapper())->map([
            NominatimFake::place('Sukiennice', 50.0617, 19.937, ['type' => 'attraction'], [
                'road' => 'Rynek Główny', 'house_number' => '1/3', 'postcode' => '31-042', 'city' => 'Kraków',
                'state' => 'województwo małopolskie', 'country' => 'Polska',
            ]),
            NominatimFake::place('Warszawa', 52.2297, 21.0122, ['type' => 'city'], ['city' => 'Warszawa', 'postcode' => '00-001', 'state' => 'mazowieckie']),
            ['name' => 'Berlin', 'lat' => '52.52', 'lon' => '13.405', 'address' => ['country_code' => 'de', 'country' => 'Deutschland']],
        ]);

        self::assertCount(3, $results);
        self::assertSame('Sukiennice, Rynek Główny 1/3, 31-042 Kraków, województwo małopolskie', $results[0]->displayName);
        self::assertSame(50.0617, $results[0]->lat);
        self::assertSame(19.937, $results[0]->lon);
        self::assertSame('attraction', $results[0]->type);
        self::assertSame('Warszawa, 00-001, mazowieckie', $results[1]->displayName, 'city equal to name is not repeated');
        self::assertSame('Berlin, Deutschland', $results[2]->displayName, 'country only outside Poland');
    }

    public function testDropsInvalidPlacesAndCapsTheList(): void
    {
        $places = [
            NominatimFake::place('Range', 91.0, 19.0),
            ['name' => 'Numbers', 'lat' => 50.0, 'lon' => 19.0],   // not the documented decimal strings
            ['name' => 'Missing'],
            ['lat' => '50.0', 'lon' => '19.0'],                    // no name parts at all
            NominatimFake::place("\u{202E}\u{200B}", 50.0, 19.0),  // only invisible characters
            'not a place',
        ];
        for ($i = 0; $i < 8; $i++) {
            $places[] = NominatimFake::place('Ok ' . $i, 50.0, 19.9, ['type' => 'Bad-Type']);
        }

        $results = (new NominatimResponseMapper())->map($places, 50);

        self::assertCount(5, $results, 'never more than 5');
        self::assertSame('Ok 0', $results[0]->displayName);
        self::assertNull($results[0]->type);
    }

    public function testLimitsDisplayNameTo255Characters(): void
    {
        $long = str_repeat('Długa ', 30);
        $results = (new NominatimResponseMapper())->map([
            NominatimFake::place('A' . $long, 50.0, 19.9, [], ['road' => 'B' . $long, 'city' => 'C' . $long, 'state' => 'D' . $long]),
        ]);

        self::assertSame(255, mb_strlen($results[0]->displayName));
    }

    public function testNotAListIsEmpty(): void
    {
        self::assertSame([], (new NominatimResponseMapper())->map(['error' => 'x']));
    }
}
