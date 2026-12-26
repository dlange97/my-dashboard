<?php

declare(strict_types=1);

namespace App\Tests\Unit\Geocoding;

use App\Geocoding\Photon\PhotonResponseMapper;
use PHPUnit\Framework\TestCase;

/** GEO-P09 / GEO-25 on GeoJSON fixtures shaped like Photon 1.3 answers. */
final class PhotonResponseMapperTest extends TestCase
{
    public function testComposesDisplayNameFromAddressParts(): void
    {
        $results = (new PhotonResponseMapper())->map($this->collection([
            $this->feature([19.937, 50.0617], [
                'name' => 'Sukiennice', 'street' => 'Rynek Główny', 'housenumber' => '1/3', 'postcode' => '31-042',
                'city' => 'Kraków', 'state' => 'województwo małopolskie', 'country' => 'Polska', 'countrycode' => 'PL',
                'osm_value' => 'attraction',
            ]),
            $this->feature([21.0122, 52.2297], ['name' => 'Warszawa', 'city' => 'Warszawa', 'postcode' => '00-001', 'state' => 'mazowieckie', 'countrycode' => 'PL', 'osm_value' => 'city']),
            $this->feature([14.55, 53.43], ['name' => 'Szczecin', 'country' => 'Deutschland', 'countrycode' => 'DE']),
        ]));

        self::assertCount(3, $results);
        self::assertSame('Sukiennice, Rynek Główny 1/3, 31-042 Kraków, województwo małopolskie', $results[0]->displayName);
        self::assertSame(50.0617, $results[0]->lat);
        self::assertSame(19.937, $results[0]->lon);
        self::assertSame('attraction', $results[0]->type);
        self::assertSame('Warszawa, 00-001, mazowieckie', $results[1]->displayName, 'city equal to name is not repeated');
        self::assertSame('Szczecin, Deutschland', $results[2]->displayName, 'country only outside Poland');
    }

    public function testDropsInvalidFeaturesAndCapsTheList(): void
    {
        $features = [
            $this->feature([50.06, 19.94], ['name' => 'Swapped']),        // lat 19.94 / lon 50.06: not Poland
            $this->feature([19.94], ['name' => 'Short']),
            $this->feature(['19.94', '50.06'], ['name' => 'Strings']),
            $this->feature([INF, 50.0], ['name' => 'Inf']),
            ['type' => 'Feature', 'geometry' => ['type' => 'Polygon', 'coordinates' => [19.9, 50.0]], 'properties' => ['name' => 'Polygon']],
            $this->feature([19.9, 50.0], []),                              // no name parts at all
            $this->feature([19.9, 50.0], ['name' => "\u{202E}\u{200B}"]), // only invisible characters
            'not a feature',
        ];
        for ($i = 0; $i < 8; $i++) {
            $features[] = $this->feature([19.9 + $i / 100, 50.0], ['name' => 'Ok ' . $i, 'osm_value' => 'Bad-Type']);
        }

        $results = (new PhotonResponseMapper())->map($this->collection($features), 50);

        self::assertCount(5, $results, 'never more than 5');
        self::assertSame('Ok 0', $results[0]->displayName);
        self::assertNull($results[0]->type);
    }

    public function testLimitsDisplayNameTo255Characters(): void
    {
        $long = str_repeat('Długa ', 30);
        $results = (new PhotonResponseMapper())->map($this->collection([
            $this->feature([19.9, 50.0], ['name' => 'A' . $long, 'street' => 'B' . $long, 'city' => 'C' . $long, 'state' => 'D' . $long]),
        ]));

        self::assertSame(255, mb_strlen($results[0]->displayName));
    }

    public function testNotACollectionIsEmpty(): void
    {
        self::assertSame([], (new PhotonResponseMapper())->map(['type' => 'Feature']));
        self::assertSame([], (new PhotonResponseMapper())->map(['type' => 'FeatureCollection', 'features' => 'x']));
    }

    /**
     * @param list<mixed>          $coordinates
     * @param array<string, mixed> $properties
     *
     * @return array<string, mixed>
     */
    private function feature(array $coordinates, array $properties): array
    {
        return ['type' => 'Feature', 'geometry' => ['type' => 'Point', 'coordinates' => $coordinates], 'properties' => $properties + ['extra' => ['x' => 1], 'osm_id' => 5]];
    }

    /**
     * @param list<mixed> $features
     *
     * @return array<string, mixed>
     */
    private function collection(array $features): array
    {
        return ['type' => 'FeatureCollection', 'features' => $features];
    }
}
