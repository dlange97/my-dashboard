<?php

declare(strict_types=1);

namespace App\Tests\Functional;

use App\Tracking\TrackingStore;

/** Price changes between checks, written by TrackingStore::saveResults() as the worker does. */
final class TrackingPriceTest extends TrackingTestCase
{
    private const WEB = 'https://otodom.pl/pl/oferta/a-ID1';
    private const GEMINI = 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/abc';

    private string $topicId;

    protected function setUp(): void
    {
        parent::setUp();
        $this->topicId = $this->createTopic()['id'];
    }

    public function testAChangeIsKeptWithBothPrices(): void
    {
        self::assertSame(1, $this->found(639_000.0));
        $this->ageLastSeen();
        self::assertSame(0, $this->rowsIn('tracking_price_point'));

        self::assertSame(0, $this->found(615_000.0));

        $item = $this->item();
        self::assertEquals([615000, 639000, true], [$item['price'], $item['previousPrice'], $item['priceTrackable']]);
        self::assertNotNull($item['priceChangedAt']);
        $points = $this->prices();
        self::assertEquals([615000, 639000], array_column($points, 'price'));
        self::assertSame(['price', 'currency', 'provider', 'seenAt'], array_keys($points[0]));
        self::assertSame('2026-01-01T00:00:00+00:00', $points[1]['seenAt']);

        // The same price, a price that is not read and a rounding difference change nothing.
        foreach ([615_000.0, null, 615_000.5] as $price) {
            $this->found($price);
        }
        self::assertEquals([615000, 639000], [$this->item()['price'], $this->item()['previousPrice']]);
        self::assertCount(2, $this->prices());

        $this->found(600_000.0);
        self::assertEquals([600000, 615000, 639000], array_column($this->prices(), 'price'));
    }

    public function testAnotherCurrencyIsNotAChange(): void
    {
        $this->found(639_000.0);
        $this->found(600_000.0);

        $this->found(150_000.0, 'EUR');

        $item = $this->item();
        self::assertEquals([150000, 'EUR', null, null], [$item['price'], $item['currency'], $item['previousPrice'], $item['priceChangedAt']]);
        self::assertCount(2, $this->prices());
    }

    public function testAPageThatChangesThePriceEveryTimeKeepsFiftyPoints(): void
    {
        for ($i = 0; $i < 60; ++$i) {
            $this->found(100_000.0 + 10 * $i);
        }

        self::assertSame(50, $this->rowsIn('tracking_price_point'));
        self::assertEquals(100_590, $this->prices()[0]['price']);
    }

    public function testAHiddenResultCollectsNoHistory(): void
    {
        $this->found(639_000.0);
        $id = $this->item()['id'];
        $this->api('PATCH', self::URL . '/results/' . $id, $this->user(self::MANAGE), ['state' => 'hidden']);

        self::assertSame(0, $this->found(500_000.0));

        self::assertSame(0, $this->rowsIn('tracking_price_point'));
        self::assertSame('hidden', $this->row($id)['state']);
        self::assertGreaterThan(TrackingStore::now('-1 minute'), $this->row($id)['last_seen_at']);
    }

    public function testResultsOfGeminiCannotBeFollowed(): void
    {
        $this->found(639_000.0, url: self::GEMINI);

        self::assertFalse($this->item()['priceTrackable']);
        self::assertSame([], $this->prices());
    }

    public function testChangesAreCountedPerPersonAndInstance(): void
    {
        $this->found(639_000.0);
        $this->found(615_000.0);
        $count = fn (string $user): int => $this->json($this->api('GET', self::URL . '/topics/' . $this->topicId, $this->user(self::VIEW, $user)))['priceChangeCount'];
        self::assertSame([1, 1], [$count('user-a'), $count('user-b')]);

        $this->api('POST', self::URL . '/topics/' . $this->topicId . '/seen', $this->user(self::VIEW), ['upTo' => (new \DateTimeImmutable('+1 minute'))->format(\DATE_ATOM)]);

        self::assertSame([0, 1], [$count('user-a'), $count('user-b')]);
        self::assertSame([], static::getContainer()->get(TrackingStore::class)->pricePoints(self::INSTANCE_B, $this->item()['id']));
    }

    private function found(?float $price, string $currency = 'PLN', string $url = self::WEB): int
    {
        return static::getContainer()->get(TrackingStore::class)->saveResults(self::INSTANCE_A, $this->topicId, 'run', 'tavily', [[
            'url' => $url, 'urlHash' => hash('sha256', $url), 'domain' => 'otodom.pl', 'title' => 'A', 'kind' => 'listing', 'price' => $price,
            'currency' => $price === null ? null : $currency, 'areaM2' => null, 'rooms' => null, 'location' => null, 'publishedAt' => null,
        ]]);
    }

    private function ageLastSeen(): void
    {
        $this->em()->getConnection()->executeStatement("UPDATE tracking_result SET last_seen_at = '2026-01-01 00:00:00'");
    }

    /** @return array<string, mixed> */
    private function item(): array
    {
        return $this->results($this->topicId)['items'][0];
    }

    /** @return list<array<string, mixed>> */
    private function prices(): array
    {
        return $this->json($this->api('GET', self::URL . '/results/' . $this->item()['id'] . '/prices', $this->user(self::VIEW)))['items'];
    }
}
