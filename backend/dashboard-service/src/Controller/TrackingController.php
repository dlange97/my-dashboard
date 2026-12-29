<?php

declare(strict_types=1);

namespace App\Controller;

use App\Dto\View\Tracking\TrackingMetaView;
use App\Dto\View\Tracking\TrackingPriceListView;
use App\Dto\View\Tracking\TrackingResultListView;
use App\Dto\View\Tracking\TrackingResultView;
use App\Dto\View\Tracking\TrackingRunListView;
use App\Dto\View\Tracking\TrackingRunView;
use App\Dto\View\Tracking\TrackingSettingsView;
use App\Dto\View\Tracking\TrackingTopicListView;
use App\Dto\View\Tracking\TrackingTopicView;
use App\Tracking\ProviderDirectory;
use App\Tracking\RunBooking;
use App\Tracking\TextCleaner;
use App\Tracking\TopicFilters;
use App\Tracking\TrackingConfig;
use App\Tracking\TrackingException;
use App\Tracking\TrackingStore;
use App\Tracking\TrackingViews;
use MyDashboard\Shared\EventListener\InstanceRequestListener;
use MyDashboard\Shared\Http\PageRequest;
use MyDashboard\Shared\Http\ProblemJsonResponse;
use MyDashboard\Shared\OpenApi\InstanceHeader;
use MyDashboard\Shared\OpenApi\ProblemResponse;
use MyDashboard\Shared\Security\JwtUser;
use MyDashboard\Shared\Validation\Violation;
use Nelmio\ApiDocBundle\Attribute\Model;
use OpenApi\Attributes as OA;
use Symfony\Bundle\FrameworkBundle\Controller\AbstractController;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Exception\AccessDeniedHttpException;
use Symfony\Component\Routing\Attribute\Route;

/**
 * Tracking: topics searched on the web with the AI / search keys of the instance. Everybody with `tracking.view` reads;
 * saving, hiding, the status and the shared note of a result need `tracking.annotate`; topics and paid or quota bound
 * checks need `tracking.manage`; the order of the keys and the money limit need
 * `integrations.manage`. Enforced in security.yaml AND in each action. Writes need `Content-Type: application/json`.
 */
#[Route('/dashboard/tracking', name: 'dashboard_tracking_')]
#[OA\Tag(name: 'Tracking')]
#[InstanceHeader]
#[ProblemResponse(401)]
#[ProblemResponse(403)]
class TrackingController extends AbstractController
{
    private const ID = '[0-9a-f-]{36}';

    public function __construct(
        private readonly TrackingStore $store,
        private readonly ProviderDirectory $providers,
        private readonly TrackingConfig $config,
        private readonly RunBooking $booking,
    ) {
    }

    #[Route('/meta', name: 'meta', methods: ['GET'])]
    #[OA\Get(summary: 'State of the keys and of the monthly limit', description: 'Requires `tracking.view`.')]
    #[OA\Response(response: 200, description: 'State.', content: new OA\JsonContent(ref: new Model(type: TrackingMetaView::class)))]
    public function meta(Request $request): JsonResponse
    {
        $user = $this->permit('tracking.view');
        $instanceId = $this->instanceId($request);
        $today = TrackingStore::now('today');

        return $this->json([
            'enabled' => $this->config->enabled,
            'providers' => $this->providers->view($instanceId, $this->seesKeys($user)),
            'budget' => $this->budget($instanceId),
            'maxTopics' => TrackingConfig::MAX_TOPICS,
            'today' => [
                'mine' => $this->store->runsSince($instanceId, $today, $user->getUserId()),
                'mineLimit' => TrackingConfig::MAX_MANUAL_RUNS_PER_USER_DAY,
                'household' => $this->store->runsSince($instanceId, $today),
                'householdLimit' => TrackingConfig::MAX_RUNS_PER_INSTANCE_DAY,
                'resetsAt' => TrackingStore::atom(TrackingStore::now('tomorrow')),
            ],
        ]);
    }

    #[Route('/settings', name: 'settings', methods: ['GET'])]
    #[OA\Get(summary: 'Order of the keys and the monthly limit', description: 'Requires `integrations.manage`.')]
    #[OA\Response(response: 200, description: 'Settings.', content: new OA\JsonContent(ref: new Model(type: TrackingSettingsView::class)))]
    public function settings(Request $request): JsonResponse
    {
        $this->permit('integrations.manage');

        return $this->json($this->settingsView($this->instanceId($request)));
    }

    #[Route('/settings', name: 'settings_save', methods: ['PUT'])]
    #[OA\Put(summary: 'Change the order of the keys and the monthly limit', description: 'Requires `integrations.manage`. `providerOrder` must name every provider exactly once; `monthlyLimitUsd` covers the paid keys (and the free ones listed in `billedProviders`) and is capped by the server.')]
    #[OA\RequestBody(required: true, content: new OA\JsonContent(required: ['providerOrder', 'monthlyLimitUsd'], properties: [new OA\Property(property: 'providerOrder', type: 'array', items: new OA\Items(type: 'string')), new OA\Property(property: 'monthlyLimitUsd', type: 'number'), new OA\Property(property: 'billedProviders', type: 'array', items: new OA\Items(type: 'string', enum: ['gemini', 'tavily', 'exa']), description: 'Free providers whose account has billing on: their calls count against the limit. Omitted = unchanged.')]))]
    #[OA\Response(response: 200, description: 'Saved.', content: new OA\JsonContent(ref: new Model(type: TrackingSettingsView::class)))]
    #[ProblemResponse(415)]
    #[ProblemResponse(422)]
    public function saveSettings(Request $request): JsonResponse
    {
        $this->permit('integrations.manage');
        $instanceId = $this->instanceId($request);

        return $this->guard(function () use ($request, $instanceId): JsonResponse {
            $body = $this->body($request, ['providerOrder', 'monthlyLimitUsd', 'billedProviders']);
            $order = $body['providerOrder'] ?? null;
            $expected = TrackingConfig::DEFAULT_ORDER;
            sort($expected);
            $given = is_array($order) && array_is_list($order) && array_filter($order, is_string(...)) === $order ? $order : [];
            $sorted = $given;
            sort($sorted);
            if ($sorted !== $expected) {
                throw Violation::exception('providerOrder', 'List every provider exactly once.');
            }
            $limit = $body['monthlyLimitUsd'] ?? null;
            $max = $this->config->maxMonthlyMicro() / 1_000_000;
            if ((!is_int($limit) && !is_float($limit)) || $limit < 0 || $limit > $max) {
                throw Violation::exception('monthlyLimitUsd', sprintf('A number between 0 and %s.', $max));
            }
            /** @var list<string> $given */
            $billed = array_key_exists('billedProviders', $body) ? $body['billedProviders'] : $this->store->settings($instanceId)['billed'];
            $allowed = array_values(array_diff(array_keys(TrackingConfig::BILLED_CALL_MICRO), TrackingConfig::ALWAYS_BILLED));
            if (!is_array($billed) || !array_is_list($billed) || array_filter($billed, static fn (mixed $p): bool => !in_array($p, $allowed, true)) !== []) {
                throw Violation::exception('billedProviders', 'A list of: ' . implode(', ', $allowed) . '.');
            }
            /** @var list<string> $billed */
            $billed = array_values(array_unique($billed));
            $this->store->transactional(fn () => $this->store->saveSettings($instanceId, $given, (int) round($limit * 1_000_000), $billed));

            return $this->json($this->settingsView($instanceId));
        });
    }

    #[Route('/topics', name: 'topics', methods: ['GET'])]
    #[OA\Get(summary: 'Tracked topics of the instance', description: 'Requires `tracking.view`. `newCount` is counted per user.')]
    #[OA\Response(response: 200, description: 'Topics.', content: new OA\JsonContent(ref: new Model(type: TrackingTopicListView::class)))]
    public function topics(Request $request): JsonResponse
    {
        $user = $this->permit('tracking.view');
        $instanceId = $this->instanceId($request);
        $items = [];
        foreach ($this->store->topics($instanceId, $user->getUserId()) as $row) {
            $last = $row['last_run_id'] === null ? null : $this->store->run($instanceId, (string) $row['last_run_id']);
            $items[] = TrackingViews::topic($row, $last, $this->seesKeys($user));
        }

        return $this->json(['items' => $items]);
    }

    #[Route('/topics', name: 'topic_create', methods: ['POST'])]
    #[OA\Post(summary: 'Create a topic', description: 'Requires `tracking.manage`. A first check is booked when a key is usable; its refusal does not fail the request.')]
    #[OA\RequestBody(required: true, content: new OA\JsonContent(required: ['type', 'name', 'filters'], properties: [new OA\Property(property: 'type', type: 'string', enum: ['real_estate', 'custom']), new OA\Property(property: 'name', type: 'string', maxLength: 100), new OA\Property(property: 'filters', type: 'object'), new OA\Property(property: 'schedule', type: 'string', enum: ['manual', 'daily', 'weekly'])]))]
    #[OA\Response(response: 201, description: 'Created.', content: new OA\JsonContent(ref: new Model(type: TrackingTopicView::class)))]
    #[ProblemResponse(415)]
    #[ProblemResponse(422)]
    public function create(Request $request): JsonResponse
    {
        $user = $this->permit('tracking.manage');
        $instanceId = $this->instanceId($request);

        return $this->guard(function () use ($request, $user, $instanceId): JsonResponse {
            $body = $this->body($request, ['type', 'name', 'filters', 'schedule']);
            $type = $body['type'] ?? null;
            if (!in_array($type, TopicFilters::TYPES, true)) {
                throw Violation::exception('type', 'Unknown type.');
            }
            $name = $this->name($body['name'] ?? null);
            $schedule = $this->schedule($body['schedule'] ?? 'weekly');
            $filters = TopicFilters::normalize($type, is_array($body['filters'] ?? null) ? $body['filters'] : []);
            $id = $this->store->transactional(function () use ($instanceId, $type, $name, $filters, $schedule, $user): string {
                $this->store->lockInstance($instanceId);
                if ($this->store->countTopics($instanceId) >= TrackingConfig::MAX_TOPICS) {
                    throw new TrackingException(422, 'tracking_topic_limit', sprintf('At most %d topics.', TrackingConfig::MAX_TOPICS));
                }

                return $this->store->insertTopic($instanceId, $type, $name, $filters, $schedule, $this->nextRun($schedule), $user->getUserId());
            });
            try {
                $this->booking->book($instanceId, $id, 'manual', $user->getUserId());
            } catch (TrackingException) {
                // No usable key or a limit: the topic exists, the screen says why it was not checked.
            }

            return $this->json($this->topicView($instanceId, $id, $user), Response::HTTP_CREATED);
        });
    }

    #[Route('/topics/{id}', name: 'topic', requirements: ['id' => self::ID], methods: ['GET'])]
    #[OA\Get(summary: 'One topic', description: 'Requires `tracking.view`.')]
    #[OA\Response(response: 200, description: 'Topic.', content: new OA\JsonContent(ref: new Model(type: TrackingTopicView::class)))]
    #[ProblemResponse(404)]
    public function show(Request $request, string $id): JsonResponse
    {
        $user = $this->permit('tracking.view');

        return $this->guard(fn (): JsonResponse => $this->json($this->topicView($this->instanceId($request), $id, $user)));
    }

    #[Route('/topics/{id}', name: 'topic_update', requirements: ['id' => self::ID], methods: ['PATCH'])]
    #[OA\Patch(summary: 'Change name, filters or schedule', description: 'Requires `tracking.manage` and the current `version` (409 otherwise). Does not start a check.')]
    #[OA\RequestBody(required: true, content: new OA\JsonContent(required: ['version'], properties: [new OA\Property(property: 'version', type: 'integer'), new OA\Property(property: 'name', type: 'string'), new OA\Property(property: 'filters', type: 'object'), new OA\Property(property: 'schedule', type: 'string', enum: ['manual', 'daily', 'weekly'])]))]
    #[OA\Response(response: 200, description: 'Saved.', content: new OA\JsonContent(ref: new Model(type: TrackingTopicView::class)))]
    #[ProblemResponse(404)]
    #[ProblemResponse(409)]
    #[ProblemResponse(422)]
    public function update(Request $request, string $id): JsonResponse
    {
        $user = $this->permit('tracking.manage');
        $instanceId = $this->instanceId($request);

        return $this->guard(function () use ($request, $user, $instanceId, $id): JsonResponse {
            $body = $this->body($request, ['version', 'name', 'filters', 'schedule']);
            $topic = $this->store->topic($instanceId, $id) ?? throw TrackingException::notFound();
            $version = $body['version'] ?? null;
            if (!is_int($version)) {
                throw Violation::exception('version', 'The version is required.');
            }
            $values = [];
            if (array_key_exists('name', $body)) {
                $values['name'] = $this->name($body['name']);
            }
            if (array_key_exists('filters', $body)) {
                $values['filters'] = json_encode(TopicFilters::normalize((string) $topic['type'], is_array($body['filters']) ? $body['filters'] : []), JSON_THROW_ON_ERROR);
            }
            // Saving a schedule also lifts a pause; the next run is never "now" (SR-T13).
            if (array_key_exists('schedule', $body)) {
                $values['schedule'] = $this->schedule($body['schedule']);
                if ($values['schedule'] !== $topic['schedule'] || $topic['paused_reason'] !== null) {
                    $values['next_run_at'] = $this->nextRun($values['schedule']);
                    $values['paused_reason'] = null;
                    $values['failure_count'] = 0;
                }
            }
            $saved = $values === []
                ? $version === (int) $topic['version']
                : $this->store->updateTopic($instanceId, $id, $version, $values);
            if (!$saved) {
                throw new TrackingException(409, 'version_conflict', 'The topic was changed in the meantime.');
            }

            return $this->json($this->topicView($instanceId, $id, $user));
        });
    }

    #[Route('/topics/{id}', name: 'topic_delete', requirements: ['id' => self::ID], methods: ['DELETE'])]
    #[OA\Delete(summary: 'Delete a topic', description: 'Requires `tracking.manage`. Removed for good after 30 days.')]
    #[OA\Response(response: 204, description: 'Deleted.')]
    #[ProblemResponse(404)]
    public function delete(Request $request, string $id): JsonResponse
    {
        $this->permit('tracking.manage');
        $instanceId = $this->instanceId($request);

        return $this->guard(function () use ($instanceId, $id): JsonResponse {
            $this->store->topic($instanceId, $id) ?? throw TrackingException::notFound();
            $this->store->softDeleteTopic($instanceId, $id);

            return $this->json(null, Response::HTTP_NO_CONTENT);
        });
    }

    #[Route('/topics/{id}/runs', name: 'run_create', requirements: ['id' => self::ID], methods: ['POST'])]
    #[OA\Post(summary: 'Check a topic now', description: 'Requires `tracking.manage` and `Content-Type: application/json`. Asynchronous; poll the run. Codes: `tracking_disabled`, `tracking_ai_not_configured`, `tracking_run_in_progress` (409), `tracking_rate_limited`, `tracking_budget_exceeded`, `tracking_providers_exhausted` (429).')]
    #[OA\Response(response: 202, description: 'Booked.', content: new OA\JsonContent(ref: new Model(type: TrackingRunView::class)))]
    #[ProblemResponse(404)]
    #[ProblemResponse(409)]
    #[ProblemResponse(415)]
    #[ProblemResponse(429)]
    public function run(Request $request, string $id): JsonResponse
    {
        $user = $this->permit('tracking.manage');
        $instanceId = $this->instanceId($request);

        return $this->guard(function () use ($request, $user, $instanceId, $id): JsonResponse {
            $this->body($request, []);
            $runId = $this->booking->book($instanceId, $id, 'manual', $user->getUserId());
            $run = $this->store->run($instanceId, $runId) ?? throw TrackingException::notFound();

            return $this->json(TrackingViews::run($run, true), Response::HTTP_ACCEPTED);
        });
    }

    #[Route('/topics/{id}/runs', name: 'runs', requirements: ['id' => self::ID], methods: ['GET'])]
    #[OA\Get(summary: 'Checks of a topic, newest first', description: 'Requires `tracking.view`. Never says who started a check.')]
    #[OA\Parameter(name: 'page', in: 'query', schema: new OA\Schema(type: 'integer'))]
    #[OA\Parameter(name: 'perPage', in: 'query', schema: new OA\Schema(type: 'integer'))]
    #[OA\Response(response: 200, description: 'A page.', content: new OA\JsonContent(ref: new Model(type: TrackingRunListView::class)))]
    #[ProblemResponse(404)]
    public function runs(Request $request, string $id): JsonResponse
    {
        $user = $this->permit('tracking.view');
        $instanceId = $this->instanceId($request);

        return $this->guard(function () use ($request, $user, $instanceId, $id): JsonResponse {
            $this->store->topic($instanceId, $id) ?? throw TrackingException::notFound();
            $page = PageRequest::fromRequest($request, 20);
            $runs = $this->store->runs($instanceId, $id, $page->perPage, $page->offset());

            return $this->json([
                'items' => array_map(fn (array $run): array => TrackingViews::historyRun($run, $this->seesKeys($user)), $runs['items']),
                'total' => $runs['total'],
                'page' => $page->page,
                'perPage' => $page->perPage,
            ]);
        });
    }

    #[Route('/runs/{id}', name: 'run_show', requirements: ['id' => self::ID], methods: ['GET'])]
    #[OA\Get(summary: 'State of a check', description: 'Requires `tracking.view`.')]
    #[OA\Response(response: 200, description: 'Run.', content: new OA\JsonContent(ref: new Model(type: TrackingRunView::class)))]
    #[ProblemResponse(404)]
    public function runShow(Request $request, string $id): JsonResponse
    {
        $user = $this->permit('tracking.view');

        return $this->guard(function () use ($request, $user, $id): JsonResponse {
            $run = $this->store->run($this->instanceId($request), $id) ?? throw TrackingException::notFound();

            return $this->json(TrackingViews::run($run, $this->seesKeys($user)));
        });
    }

    #[Route('/topics/{id}/results', name: 'results', requirements: ['id' => self::ID], methods: ['GET'])]
    #[OA\Get(summary: 'Results of a topic', description: 'Requires `tracking.view`.')]
    #[OA\Parameter(name: 'view', in: 'query', schema: new OA\Schema(type: 'string', enum: ['new', 'all', 'saved', 'hidden']))]
    #[OA\Parameter(name: 'page', in: 'query', schema: new OA\Schema(type: 'integer'))]
    #[OA\Parameter(name: 'perPage', in: 'query', schema: new OA\Schema(type: 'integer'))]
    #[OA\Response(response: 200, description: 'A page.', content: new OA\JsonContent(ref: new Model(type: TrackingResultListView::class)))]
    #[ProblemResponse(404)]
    public function results(Request $request, string $id): JsonResponse
    {
        $user = $this->permit('tracking.view');
        $instanceId = $this->instanceId($request);

        return $this->guard(function () use ($request, $user, $instanceId, $id): JsonResponse {
            $this->store->topic($instanceId, $id) ?? throw TrackingException::notFound();
            $view = (string) $request->query->get('view', 'all');
            $page = PageRequest::fromRequest($request, 30);
            $results = $this->store->results($instanceId, $id, $user->getUserId(), $view, $page->perPage, $page->offset());

            return $this->json([
                'items' => array_map(TrackingViews::result(...), $results['items']),
                'listPages' => array_map(TrackingViews::result(...), $this->store->listPages($instanceId, $id)),
                'counts' => $this->store->resultCounts($instanceId, $id, $user->getUserId()),
                'total' => $results['total'],
                'page' => $page->page,
                'perPage' => $page->perPage,
            ]);
        });
    }

    #[Route('/results/{id}', name: 'result_update', requirements: ['id' => self::ID], methods: ['PATCH'])]
    #[OA\Patch(summary: 'Save, hide or restore a result', description: 'Requires `tracking.annotate`. Keeps the status and the note.')]
    #[OA\RequestBody(required: true, content: new OA\JsonContent(required: ['state'], properties: [new OA\Property(property: 'state', type: 'string', enum: ['active', 'saved', 'hidden'])]))]
    #[OA\Response(response: 200, description: 'Saved.', content: new OA\JsonContent(ref: new Model(type: TrackingResultView::class)))]
    #[ProblemResponse(404)]
    #[ProblemResponse(422)]
    public function resultUpdate(Request $request, string $id): JsonResponse
    {
        $this->permit('tracking.annotate');
        $instanceId = $this->instanceId($request);

        return $this->guard(function () use ($request, $instanceId, $id): JsonResponse {
            $state = $this->body($request, ['state'])['state'] ?? null;
            if (!in_array($state, ['active', 'saved', 'hidden'], true)) {
                throw Violation::exception('state', 'Unknown state.');
            }
            $this->store->result($instanceId, $id) ?? throw TrackingException::notFound();
            $this->store->setResultState($instanceId, $id, $state);

            return $this->json(TrackingViews::result($this->store->result($instanceId, $id) ?? throw TrackingException::notFound()));
        });
    }

    #[Route('/results/{id}/annotation', name: 'result_annotate', requirements: ['id' => self::ID], methods: ['PATCH'])]
    #[OA\Patch(summary: 'Set the status or the shared note of a result', description: 'Requires `tracking.annotate` and the current `annotationVersion` as `version`. At least one of `status` and `note`; null clears, omitted = unchanged. A result with a status or note becomes saved. Codes (409): `version_conflict`, `tracking_result_hidden` (restore it first).')]
    #[OA\RequestBody(required: true, content: new OA\JsonContent(required: ['version'], properties: [new OA\Property(property: 'version', type: 'integer'), new OA\Property(property: 'status', type: 'string', enum: ['to_view', 'contacted', 'viewed', 'rejected'], nullable: true), new OA\Property(property: 'note', type: 'string', maxLength: 1000, nullable: true)]))]
    #[OA\Response(response: 200, description: 'Saved.', content: new OA\JsonContent(ref: new Model(type: TrackingResultView::class)))]
    #[ProblemResponse(404)]
    #[ProblemResponse(409)]
    #[ProblemResponse(415)]
    #[ProblemResponse(422)]
    public function annotate(Request $request, string $id): JsonResponse
    {
        $user = $this->permit('tracking.annotate');
        $instanceId = $this->instanceId($request);

        return $this->guard(function () use ($request, $user, $instanceId, $id): JsonResponse {
            $body = $this->body($request, ['version', 'status', 'note']);
            $version = $body['version'] ?? null;
            if (!is_int($version)) {
                throw Violation::exception('version', 'The version is required.');
            }
            $values = $this->annotation($body);
            // 404 before 409: a conflict must not confirm an id of another instance (SR-ZB06).
            $result = $this->store->result($instanceId, $id) ?? throw TrackingException::notFound();
            if ($result['state'] === 'hidden') {
                throw new TrackingException(409, 'tracking_result_hidden', 'The result is hidden. Restore it first.');
            }
            if (!$this->store->annotate($instanceId, $id, $version, $values, $user->getUserId())) {
                throw new TrackingException(409, 'version_conflict', 'The result was changed in the meantime.');
            }

            return $this->json(TrackingViews::result($this->store->result($instanceId, $id) ?? throw TrackingException::notFound()));
        });
    }

    #[Route('/results/{id}/prices', name: 'result_prices', requirements: ['id' => self::ID], methods: ['GET'])]
    #[OA\Get(summary: 'Prices read for a result, newest first', description: 'Requires `tracking.view`. Empty until the first change; at most 50.')]
    #[OA\Response(response: 200, description: 'Prices.', content: new OA\JsonContent(ref: new Model(type: TrackingPriceListView::class)))]
    #[ProblemResponse(404)]
    public function prices(Request $request, string $id): JsonResponse
    {
        $this->permit('tracking.view');
        $instanceId = $this->instanceId($request);

        return $this->guard(function () use ($instanceId, $id): JsonResponse {
            $this->store->result($instanceId, $id) ?? throw TrackingException::notFound();

            return $this->json(['items' => array_map(TrackingViews::pricePoint(...), $this->store->pricePoints($instanceId, $id))]);
        });
    }

    #[Route('/topics/{id}/seen', name: 'seen', requirements: ['id' => self::ID], methods: ['POST'])]
    #[OA\Post(summary: 'Mark the results as seen by the current user', description: 'Requires `tracking.view`. `upTo` = time of the newest result shown.')]
    #[OA\RequestBody(required: true, content: new OA\JsonContent(required: ['upTo'], properties: [new OA\Property(property: 'upTo', type: 'string', format: 'date-time')]))]
    #[OA\Response(response: 204, description: 'Stored.')]
    #[ProblemResponse(404)]
    #[ProblemResponse(422)]
    public function seen(Request $request, string $id): JsonResponse
    {
        $user = $this->permit('tracking.view');
        $instanceId = $this->instanceId($request);

        return $this->guard(function () use ($request, $user, $instanceId, $id): JsonResponse {
            $upTo = $this->body($request, ['upTo'])['upTo'] ?? null;
            $time = is_string($upTo) ? \DateTimeImmutable::createFromFormat(\DATE_ATOM, $upTo) : false;
            if ($time === false) {
                throw Violation::exception('upTo', 'An ISO 8601 date and time is required.');
            }
            $this->store->topic($instanceId, $id) ?? throw TrackingException::notFound();
            $value = min($time->setTimezone(new \DateTimeZone('UTC'))->format('Y-m-d H:i:s'), TrackingStore::now());
            $this->store->markSeen($instanceId, $id, $user->getUserId(), $value);

            return $this->json(null, Response::HTTP_NO_CONTENT);
        });
    }

    /** @return array<string, mixed> */
    private function topicView(string $instanceId, string $id, JwtUser $user): array
    {
        foreach ($this->store->topics($instanceId, $user->getUserId()) as $row) {
            if ($row['id'] === $id) {
                $last = $row['last_run_id'] === null ? null : $this->store->run($instanceId, (string) $row['last_run_id']);

                return TrackingViews::topic($row, $last, $this->seesKeys($user));
            }
        }

        throw TrackingException::notFound();
    }

    /** @return array<string, mixed> */
    private function settingsView(string $instanceId): array
    {
        return [
            'providers' => $this->providers->view($instanceId, true),
            'budget' => $this->budget($instanceId),
            'maxLimitUsd' => $this->config->maxMonthlyMicro() / 1_000_000,
        ];
    }

    /** @return array<string, mixed> */
    private function budget(string $instanceId): array
    {
        $budget = $this->store->budget($instanceId);

        return [
            'limitUsd' => $this->providers->monthlyLimitMicro($instanceId) / 1_000_000,
            'spentUsd' => $budget['spent'] / 1_000_000,
            'reservedUsd' => $budget['reserved'] / 1_000_000,
            'month' => TrackingStore::month(),
        ];
    }

    /**
     * @param array<mixed> $body
     *
     * @return array{status?: string|null, note?: string|null}
     */
    private function annotation(array $body): array
    {
        $values = [];
        if (array_key_exists('status', $body)) {
            $status = $body['status'];
            if ($status !== null && !in_array($status, TrackingConfig::RESULT_STATUSES, true)) {
                throw Violation::exception('status', 'Unknown status.');
            }
            $values['status'] = $status;
        }
        if (array_key_exists('note', $body)) {
            $note = $body['note'];
            if ($note !== null && !is_string($note)) {
                throw Violation::exception('note', 'Text is required.');
            }
            $note = TextCleaner::note($note ?? '');
            if (mb_strlen($note) > TrackingConfig::MAX_NOTE_LENGTH) {
                throw Violation::exception('note', sprintf('At most %d characters.', TrackingConfig::MAX_NOTE_LENGTH));
            }
            $values['note'] = $note === '' ? null : $note;
        }
        if ($values === []) {
            throw Violation::exception('', 'Send a status or a note.');
        }

        return $values;
    }

    private function name(mixed $value): string
    {
        $name = is_string($value) && mb_strlen($value) <= 100 ? TextCleaner::clean($value, 100) : '';
        if ($name === '') {
            throw Violation::exception('name', 'A name of 1 to 100 characters is required.');
        }

        return $name;
    }

    private function schedule(mixed $value): string
    {
        if (!in_array($value, ['manual', 'daily', 'weekly'], true)) {
            throw Violation::exception('schedule', 'Unknown frequency.');
        }

        return $value;
    }

    private function nextRun(string $schedule): ?string
    {
        return match ($schedule) {
            'daily' => TrackingStore::now('+24 hours'),
            'weekly' => TrackingStore::now('+7 days'),
            default => null,
        };
    }

    /**
     * JSON object with known keys only (no mass assignment). Requiring the JSON content type on every write means no
     * simple cross-site form can trigger one.
     *
     * @param list<string> $allowed
     *
     * @return array<mixed>
     */
    private function body(Request $request, array $allowed): array
    {
        if (strtolower(trim(explode(';', (string) $request->headers->get('Content-Type'))[0])) !== 'application/json') {
            throw new TrackingException(415, 'unsupported_media_type', 'Content-Type must be application/json.');
        }
        $content = $request->getContent();
        $data = $content === '' ? [] : json_decode($content, true, 8);
        if (!is_array($data) || ($data !== [] && array_is_list($data))) {
            throw new TrackingException(400, 'invalid_json', 'A JSON object is required.');
        }
        if (array_diff(array_map(strval(...), array_keys($data)), $allowed) !== []) {
            throw Violation::exception('', 'The request contains unknown fields.');
        }

        return $data;
    }

    /** @param \Closure(): JsonResponse $action */
    private function guard(\Closure $action): JsonResponse
    {
        try {
            return $action();
        } catch (TrackingException $e) {
            return new ProblemJsonResponse($e->status, $e->getMessage(), null, ['code' => $e->errorCode]);
        }
    }

    /** Why a key failed, its used calls and the cost of a check are for those who manage them (SR-ZB16, SR-ZB17). */
    private function seesKeys(JwtUser $user): bool
    {
        return array_intersect(['tracking.manage', 'integrations.manage'], $user->getPermissions()) !== [];
    }

    private function permit(string $permission): JwtUser
    {
        $user = $this->getUser();
        if (!$user instanceof JwtUser || !in_array($permission, $user->getPermissions(), true)) {
            throw new AccessDeniedHttpException('Access denied.');
        }

        return $user;
    }

    private function instanceId(Request $request): string
    {
        $instanceId = $request->attributes->get(InstanceRequestListener::ATTRIBUTE);
        if (!is_string($instanceId) || $instanceId === '') {
            throw new AccessDeniedHttpException('Access denied.');
        }

        return $instanceId;
    }
}
