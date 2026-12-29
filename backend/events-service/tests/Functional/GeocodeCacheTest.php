<?php

declare(strict_types=1);

namespace App\Tests\Functional;

use App\Geocoding\GeocodeCache;
use App\Geocoding\GeocodeResult;
use Psr\Log\NullLogger;
use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Component\Clock\MockClock;
use Symfony\Component\Console\Tester\CommandTester;

/** GEO-P15 (TTL 7 d / 1 h, entry <= 4 KiB) and GEO-P17 (bounded by app:geocoding:prune-cache). */
final class GeocodeCacheTest extends EventsWebTestCase
{
    protected function setUp(): void
    {
        parent::setUp();
        $this->em()->getConnection()->executeStatement('DELETE FROM ' . GeocodeCache::TABLE);
    }

    public function testTtlOfResultsAndEmptyAnswers(): void
    {
        $clock = new MockClock('2026-12-24 12:00:00');
        $cache = new GeocodeCache($this->em()->getConnection(), $clock, new NullLogger());
        $hit = [new GeocodeResult(50.06, 19.94, 'Kraków', 'city')];

        $cache->set('a', $hit);
        $cache->set('b', []);
        self::assertEquals($hit, $cache->get('a'));
        self::assertSame([], $cache->get('b'));

        $clock->modify('+1 hour +1 second');
        self::assertNull($cache->get('b'), 'empty answer expires after 1 h');
        self::assertEquals($hit, $cache->get('a'));

        $clock->modify('+7 days');
        self::assertNull($cache->get('a'), 'results expire after 7 days');
    }

    public function testOversizedEntryIsNotStoredAndCorruptEntryIsAMiss(): void
    {
        $cache = new GeocodeCache($this->em()->getConnection(), new MockClock(), new NullLogger());
        $big = [];
        for ($i = 0; $i < 5; $i++) {
            $big[] = new GeocodeResult(50.0, 19.0, str_repeat('中', 255), 'city');
        }

        $cache->set('big', $big);
        self::assertNull($cache->get('big'));

        $this->em()->getConnection()->insert(GeocodeCache::TABLE, [
            'cache_key' => 'bad', 'payload' => '[{"lat":"x"}]', 'expires_at' => '2999-01-01 00:00:00', 'created_at' => '2026-01-01 00:00:00',
        ]);
        self::assertNull($cache->get('bad'));
    }

    public function testPruneCommandDeletesExpiredAndSurplusEntries(): void
    {
        $connection = $this->em()->getConnection();
        $rows = [['old', '2000-01-01 00:00:00', '2000-01-01 00:00:00']];
        for ($i = 0; $i < 4; $i++) {
            $rows[] = ['k' . $i, '2999-01-01 00:00:00', '2026-12-0' . ($i + 1) . ' 00:00:00'];
        }
        foreach ($rows as [$key, $expires, $created]) {
            $connection->insert(GeocodeCache::TABLE, ['cache_key' => $key, 'payload' => '[]', 'expires_at' => $expires, 'created_at' => $created]);
        }

        $tester = new CommandTester((new Application(static::$kernel))->find('app:geocoding:prune-cache'));
        $tester->execute(['--max-entries' => '2']);

        self::assertSame(0, $tester->getStatusCode());
        self::assertStringContainsString('expired=1 overflow=2 remaining=2', $tester->getDisplay());
        self::assertSame(['k2', 'k3'], $connection->fetchFirstColumn('SELECT cache_key FROM ' . GeocodeCache::TABLE . ' ORDER BY cache_key'));
    }
}
