<?php

declare(strict_types=1);

namespace App\Tests\Unit\Geocoding;

use App\Geocoding\Nominatim\GeocodingHttpClientFactory;
use PHPUnit\Framework\TestCase;
use Psr\Log\LoggerInterface;
use Psr\Log\NullLogger;

/** GEO-31: the production geocoding client logs nothing (the framework client logs URLs = queries). */
final class GeocodingHttpClientFactoryTest extends TestCase
{
    public function testClientHasNoRealLogger(): void
    {
        $client = GeocodingHttpClientFactory::create();

        $logger = null;
        for ($class = new \ReflectionClass($client); $class !== false; $class = $class->getParentClass()) {
            if ($class->hasProperty('logger')) {
                $logger = $class->getProperty('logger')->getValue($client);
                break;
            }
        }

        self::assertTrue($logger === null || $logger instanceof NullLogger, get_debug_type($logger));
        self::assertNotInstanceOf(LoggerInterface::class, $logger instanceof NullLogger ? null : $logger);
    }
}
