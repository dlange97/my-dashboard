<?php

declare(strict_types=1);

namespace App\Geocoding\Photon;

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
    /** G1-S01: longer than Photon's `-query-timeout 1`, so Photon gives up first and never computes for nobody. */
    public const TIMEOUT = 1.5;
    public const MAX_DURATION = 2.0;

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
