<?php

declare(strict_types=1);

namespace App\Controller;

use App\Dto\View\GeocodeReverseView;
use App\Dto\View\GeocodeSearchView;
use App\Geocoding\Exception\GeocodingDisabledException;
use App\Geocoding\Exception\GeocodingRateLimitedException;
use App\Geocoding\Exception\GeocodingUnavailableException;
use App\Geocoding\Exception\InvalidGeocodeRequestException;
use App\Geocoding\GeocodeResult;
use App\Geocoding\GeocodingCaller;
use App\Geocoding\GeocodingService;
use App\Geocoding\GeocodingSettings;
use App\Geocoding\Guard\GeocodingRateLimits;
use App\Geocoding\Query\GeocodeQueryParser;
use MyDashboard\Shared\EventListener\InstanceRequestListener;
use MyDashboard\Shared\EventSubscriber\RateLimitSubscriber;
use MyDashboard\Shared\Http\ProblemHttpException;
use MyDashboard\Shared\OpenApi\InstanceHeader;
use MyDashboard\Shared\OpenApi\ProblemResponse;
use Nelmio\ApiDocBundle\Attribute\Model;
use OpenApi\Attributes as OA;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\Routing\Attribute\Route;

/**
 * Geocoding proxy to our own Photon instance (G1, K23). `events.manage` only (security.yaml), instance verified
 * by InstanceRequestListener. Responses are `no-store` (NoStoreResponseSubscriber) and say nothing about the
 * cache (GEO-35). The client never learns which geocoder answers (GEO-P08).
 */
#[Route('/events/geocode', name: 'events_geocode_')]
#[OA\Tag(name: 'Geocoding')]
#[InstanceHeader]
#[ProblemResponse(400, 'Invalid parameters: `code` is invalid_query, query_too_short, query_too_long, invalid_coordinates, invalid_language or unknown_parameter.')]
#[ProblemResponse(401)]
#[ProblemResponse(403, 'Missing `events.manage` or no access to the instance.')]
#[ProblemResponse(429, 'Geocoding limit of the user, instance or IP exhausted: `code` rate_limited, `Retry-After`.')]
#[ProblemResponse(503, '`code` geocoding_disabled (switched off, no Retry-After) or geocoding_unavailable (`Retry-After`).')]
final class GeocodeController extends AbstractAppController
{
    public function __construct(
        private readonly GeocodingService $geocoding,
        private readonly GeocodeQueryParser $parser,
        private readonly GeocodingSettings $settings,
    ) {
    }

    #[Route('/search', name: 'search', methods: ['GET'])]
    #[OA\Get(
        summary: 'Address search (autocomplete)',
        description: 'Up to 5 places for a free-text query (Poland). Send after a 300 ms debounce, from 3 characters, one request in flight per field. Limits: 60/min and 2000/day per user, 20000/day per instance, 90/min per IP; cache hits count.',
    )]
    #[OA\Parameter(name: 'q', in: 'query', required: true, description: 'Text, 3-100 characters after normalization, at most 10 words of at most 40 characters each, at least 2 letters or digits; longer is 400 query_too_long.', schema: new OA\Schema(type: 'string', minLength: 3, maxLength: 100))]
    #[OA\Parameter(name: 'lang', in: 'query', required: false, schema: new OA\Schema(type: 'string', default: 'pl', enum: ['pl', 'en']))]
    #[OA\Parameter(name: 'lat', in: 'query', required: false, description: 'Location bias (map centre), together with lon; rounded to 2 decimals.', schema: new OA\Schema(type: 'number', maximum: 90, minimum: -90))]
    #[OA\Parameter(name: 'lon', in: 'query', required: false, description: 'Location bias, together with lat.', schema: new OA\Schema(type: 'number', maximum: 180, minimum: -180))]
    #[OA\Response(response: 200, description: 'Places (0-5).', content: new OA\JsonContent(ref: new Model(type: GeocodeSearchView::class)))]
    public function search(Request $request): JsonResponse
    {
        try {
            $results = $this->run($request, GeocodingRateLimits::SEARCH, function (GeocodingCaller $caller) use ($request): array {
                return $this->geocoding->search($this->parser->parseSearch($request), $caller);
            });
        } catch (ProblemHttpException $e) {
            return $this->unavailable($e);
        }

        return $this->json(['items' => array_map(static fn (GeocodeResult $r): array => $r->toArray(), $results)] + $this->meta());
    }

    #[Route('/reverse', name: 'reverse', methods: ['GET'])]
    #[OA\Get(
        summary: 'Place at a point',
        description: 'The nearest place within 1 km, or `item: null`. Limits: 30/min and 500/day per user, 20000/day per instance, 90/min per IP; cache hits count.',
    )]
    #[OA\Parameter(name: 'lat', in: 'query', required: true, description: 'Decimal degrees, rounded to 5 decimals.', schema: new OA\Schema(type: 'number', maximum: 90, minimum: -90))]
    #[OA\Parameter(name: 'lon', in: 'query', required: true, schema: new OA\Schema(type: 'number', maximum: 180, minimum: -180))]
    #[OA\Parameter(name: 'lang', in: 'query', required: false, schema: new OA\Schema(type: 'string', default: 'pl', enum: ['pl', 'en']))]
    #[OA\Response(response: 200, description: 'Place or null.', content: new OA\JsonContent(ref: new Model(type: GeocodeReverseView::class)))]
    public function reverse(Request $request): JsonResponse
    {
        try {
            $result = $this->run($request, GeocodingRateLimits::REVERSE, function (GeocodingCaller $caller) use ($request): ?GeocodeResult {
                return $this->geocoding->reverse($this->parser->parseReverse($request), $caller);
            });
        } catch (ProblemHttpException $e) {
            return $this->unavailable($e);
        }

        return $this->json(['item' => $result?->toArray()] + $this->meta());
    }

    /**
     * @template T
     *
     * @param GeocodingRateLimits::SEARCH|GeocodingRateLimits::REVERSE $endpoint
     * @param callable(GeocodingCaller): T                               $call
     *
     * @return T
     */
    private function run(Request $request, string $endpoint, callable $call): mixed
    {
        try {
            $caller = $this->caller($request);
            $this->geocoding->admit($endpoint, $caller);

            return $call($caller);
        } catch (InvalidGeocodeRequestException $e) {
            throw new ProblemHttpException(400, $e->getMessage(), $e->problemCode);
        } catch (GeocodingDisabledException) {
            throw new ProblemHttpException(503, 'Address search is switched off.', 'geocoding_disabled');
        } catch (GeocodingUnavailableException $e) {
            throw new ProblemHttpException(
                503,
                'Address search is temporarily unavailable.',
                'geocoding_unavailable',
                headers: ['Retry-After' => (string) $e->retryAfter],
                extra: ['retryAfter' => $e->retryAfter],
            );
        } catch (GeocodingRateLimitedException $e) {
            throw new ProblemHttpException(
                429,
                'Too many address searches.',
                RateLimitSubscriber::CODE_RATE_LIMITED,
                headers: ['Retry-After' => (string) $e->retryAfter],
                extra: ['retryAfter' => $e->retryAfter],
            );
        }
    }

    /**
     * G1-S08: an expected 503 (switched off, Photon unavailable) is answered here instead of going through the kernel
     * exception path, which logs every 5xx as CRITICAL/ERROR per user request (alert noise, log flooding). The
     * service has already logged it at info/warning level. Every other problem (400, 429) takes the usual path.
     */
    private function unavailable(ProblemHttpException $e): JsonResponse
    {
        if ($e->getStatusCode() !== 503) {
            throw $e;
        }

        return $e->toResponse();
    }

    private function caller(Request $request): GeocodingCaller
    {
        $instanceId = $request->attributes->get(InstanceRequestListener::ATTRIBUTE);

        return new GeocodingCaller(
            is_string($instanceId) ? $instanceId : '',
            $this->getOwnerId(),
            $request->getClientIp() ?? '0.0.0.0',
        );
    }

    /** @return array{attribution: string, attributionUrl: string, datasetVersion: string} */
    private function meta(): array
    {
        return [
            'attribution'    => GeocodingSettings::ATTRIBUTION,
            'attributionUrl' => GeocodingSettings::ATTRIBUTION_URL,
            'datasetVersion' => $this->settings->datasetVersion(),
        ];
    }
}
