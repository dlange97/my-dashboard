<?php

declare(strict_types=1);

namespace App\Geocoding\Nominatim;

use Psr\Log\LoggerAwareInterface;
use Psr\Log\NullLogger;
use Symfony\Component\HttpClient\HttpClient;
use Symfony\Contracts\HttpClient\HttpClientInterface;

/**
 * HTTP client of the geocoding proxy (GEO-17, GEO-31). Deliberately NOT the framework `http_client`: that one gets
 * the `http_client` log channel, which writes the full request URL (and so the query) on every request and on
 * every error. This client has a NullLogger, no redirects, short timeouts and ignores proxy env variables.
 */
final class GeocodingHttpClientFactory
{
    /** A public service on the internet: generous, but never blocking a PHP-FPM worker for long. */
    public const TIMEOUT = 4.0;
    public const MAX_DURATION = 5.0;

    public static function create(): HttpClientInterface
    {
        $client = HttpClient::create([
            'max_redirects' => 0,
            'timeout'       => self::TIMEOUT,
            'max_duration'  => self::MAX_DURATION,
            'no_proxy'      => '*',
            'http_version'  => '1.1',
        ]);
        if ($client instanceof LoggerAwareInterface) {
            $client->setLogger(new NullLogger());
        }

        return $client;
    }
}
