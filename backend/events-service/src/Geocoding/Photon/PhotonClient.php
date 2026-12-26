<?php

declare(strict_types=1);

namespace App\Geocoding\Photon;

use App\Geocoding\Exception\UpstreamException;
use App\Geocoding\GeocodingSettings;
use App\Geocoding\Query\GeocodeReverseQuery;
use App\Geocoding\Query\GeocodeSearchQuery;
use Symfony\Contracts\HttpClient\Exception\TimeoutExceptionInterface;
use Symfony\Contracts\HttpClient\HttpClientInterface;

/**
 * The only code that talks to Photon (GEO-P07). Two paths (`/api`, `/reverse`), parameters built here from a
 * closed list (never from the client), a fixed User-Agent and Accept header and nothing else from the user's
 * request (GEO-34, GEO-P23). The response must be a 200 `application/json` of at most 32 KiB, read as a stream
 * and cut off past the limit (GEO-18). Every failure becomes an UpstreamException with a fixed reason: HttpClient
 * messages contain the URL and are never propagated (GEO-32).
 */
final readonly class PhotonClient
{
    public const RESPONSE_MAX_BYTES = 32 * 1024;
    public const SEARCH_LIMIT = 5;
    public const REVERSE_RADIUS_KM = 1;

    public function __construct(
        private HttpClientInterface $http,
        private GeocodingSettings $settings,
    ) {
    }

    /** @return array<mixed> */
    public function search(GeocodeSearchQuery $query): array
    {
        $params = ['q' => $query->text, 'limit' => self::SEARCH_LIMIT, 'lang' => $query->lang];
        if ($query->biasLat !== null && $query->biasLon !== null) {
            $params['lat'] = $query->biasLat;
            $params['lon'] = $query->biasLon;
        }

        return $this->get('/api', $params);
    }

    /** @return array<mixed> */
    public function reverse(GeocodeReverseQuery $query): array
    {
        return $this->get('/reverse', [
            'lat'    => $query->lat,
            'lon'    => $query->lon,
            'limit'  => 1,
            'lang'   => $query->lang,
            'radius' => self::REVERSE_RADIUS_KM,
        ]);
    }

    /**
     * @param '/api'|'/reverse'                $path
     * @param array<string, string|int|float> $params
     *
     * @return array<mixed>
     */
    private function get(string $path, array $params): array
    {
        $url = $this->settings->endpoint()->url($path) . '?' . http_build_query($params, '', '&', PHP_QUERY_RFC3986);

        try {
            $response = $this->http->request('GET', $url, [
                'headers'       => ['User-Agent' => $this->settings->userAgent(), 'Accept' => 'application/json'],
                'max_redirects' => 0,
                'timeout'       => GeocodingHttpClientFactory::TIMEOUT,
                'max_duration'  => GeocodingHttpClientFactory::MAX_DURATION,
                'buffer'        => false,
            ]);

            $status = $response->getStatusCode();
            if ($status !== 200) {
                $response->cancel();
                throw new UpstreamException($status >= 300 && $status < 400 ? 'redirect' : 'status_' . intdiv($status, 100) . 'xx');
            }

            $headers = $response->getHeaders(false);
            $contentType = strtolower($headers['content-type'][0] ?? '');
            if (!str_starts_with($contentType, 'application/json')) {
                $response->cancel();
                throw new UpstreamException('content_type');
            }
            $declared = $headers['content-length'][0] ?? null;
            if ($declared !== null && (int) $declared > self::RESPONSE_MAX_BYTES) {
                $response->cancel();
                throw new UpstreamException('too_large');
            }

            $body = '';
            foreach ($this->http->stream($response, GeocodingHttpClientFactory::TIMEOUT) as $chunk) {
                if ($chunk->isTimeout()) {
                    $response->cancel();
                    throw new UpstreamException('timeout');
                }
                $body .= $chunk->getContent();
                if (strlen($body) > self::RESPONSE_MAX_BYTES) {
                    $response->cancel();
                    throw new UpstreamException('too_large');
                }
            }
        } catch (UpstreamException $e) {
            throw $e;
        } catch (TimeoutExceptionInterface) {
            throw new UpstreamException('timeout');
        } catch (\Throwable $e) {
            // Transport, redirect and decoding errors of HttpClient: the message would carry the URL.
            throw new UpstreamException(str_contains(strtolower($e->getMessage()), 'timeout') ? 'timeout' : 'transport');
        }

        try {
            $data = json_decode($body, true, 8, JSON_THROW_ON_ERROR);
        } catch (\JsonException) {
            throw new UpstreamException('invalid_json');
        }
        if (!is_array($data)) {
            throw new UpstreamException('invalid_json');
        }

        return $data;
    }
}
