<?php

declare(strict_types=1);

namespace App\Controller;

use App\Checklist\ChangeFeed;
use App\Checklist\ChecklistRateLimiter;
use App\Checklist\ChecklistService;
use App\Checklist\ParticipantDirectory;
use App\Checklist\SyncService;
use App\Dto\Input\ShareInput;
use App\Dto\View\Checklist\ChecklistChangesView;
use App\Dto\View\Checklist\ChecklistRunDetailView;
use App\Dto\View\Checklist\ChecklistRunEventView;
use App\Dto\View\Checklist\ChecklistRunView;
use App\Dto\View\Checklist\ChecklistSyncRequestView;
use App\Dto\View\Checklist\ChecklistSyncResponseView;
use App\Dto\View\Checklist\ChecklistTemplateDetailView;
use App\Dto\View\Checklist\ChecklistTemplateView;
use MyDashboard\Shared\ClientVersion\ClientVersionPolicy;
use MyDashboard\Shared\EventListener\InstanceRequestListener;
use MyDashboard\Shared\Http\PageRequest;
use MyDashboard\Shared\Http\ProblemHttpException;
use MyDashboard\Shared\OpenApi\InstanceHeader;
use MyDashboard\Shared\OpenApi\ListResponse;
use MyDashboard\Shared\OpenApi\PageQuery;
use MyDashboard\Shared\OpenApi\PerPageQuery;
use MyDashboard\Shared\OpenApi\ProblemResponse;
use MyDashboard\Shared\Security\JwtUser;
use Nelmio\ApiDocBundle\Attribute\Model;
use OpenApi\Attributes as OA;
use Symfony\Bundle\FrameworkBundle\Controller\AbstractController;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Attribute\MapRequestPayload;
use Symfony\Component\Routing\Attribute\Route;

/**
 * Checklists (C0). Content changes go through `POST /sync` only; REST covers reads and the online administration
 * (share, unshare, restore). Static routes come before `{id}` routes; ids are lower-case UUID v7 (anything else is
 * 404, like an inaccessible resource, SR-C23).
 */
#[Route('/dashboard/checklists', name: 'dashboard_checklists_')]
#[OA\Tag(name: 'Checklists')]
#[InstanceHeader]
#[ProblemResponse(401)]
#[ProblemResponse(403)]
class ChecklistController extends AbstractController
{
    public const ID = '[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
    public const USER_ID = '[A-Za-z0-9_-]{1,64}';

    public function __construct(
        private readonly ChecklistService $checklists,
        private readonly SyncService $sync,
        private readonly ChangeFeed $feed,
        private readonly ParticipantDirectory $participants,
        private readonly ClientVersionPolicy $clientVersion,
        private readonly ChecklistRateLimiter $limiter,
    ) {
    }

    #[Route('/sync', name: 'sync', methods: ['POST'])]
    #[OA\Post(
        summary: 'Apply queued operations and fetch changes (offline sync)',
        description: <<<'MD'
            Requires `checklists.view`; every operation is authorized on its own (C0 §3): `run_item.set_state`,
            `run.complete` and `run.abandon` need `view`, every other type `manage`. Batch: ≤ 200 operations, ≤ 10
            `run.start`, ≤ 2000 items in payloads, body ≤ 256 KiB; violations are 422 (`batch_invalid` /
            `batch_too_large`) and nothing is applied. Requires `X-Client-Version` ≥ `X-Min-Client-Version`
            (426 `client_outdated`).

            Payload members (unknown members → `validation_failed`):
            `template.create {title, description?, sections?[{id,title,position}], items?[{id,sectionId?,text,note?,required?,position}]}`,
            `template.update {title?, description?}` + expected, `template.delete {}` (owner),
            `section.create {templateId,title,position}`, `section.update {title}` + expected, `section.move {position}`, `section.delete {}`,
            `item.create {templateId,sectionId?,text,note?,required?,position}`, `item.update {text?,note?,required?}` + expected,
            `item.move {position, sectionId?}`, `item.delete {}`,
            `run.start {templateId, templateVersionAtStart, title?, items[{id,sourceItemId,sectionId?,sectionTitle?,text,note?,required?,position,state?=unchecked}]}`,
            `run.update {title}` + expected, `run.complete|run.abandon {}` + expected `{status: in_progress}`,
            `run.reopen {}` + expected `{status: completed|abandoned}`, `run.delete {}`,
            `run_item.set_state {state}` + expected `{state}`, `run_item.create {runId,sectionId?,text,note?,required?,position}`,
            `run_item.update {text?,note?,required?}` + expected, `run_item.delete {}` (ad hoc items only).

            When `templateVersionAtStart` equals the template version the server builds the snapshot itself and
            keeps the client's run item ids by `sourceItemId` (SR-C8). An older version is a client snapshot and is
            stored as given; a version newer than the template is `validation_failed`.

            Limits: 60 requests per minute per user and instance; operations per user over all instances: a burst of
            1000, then 10 per second (600 per minute), and at most 20000 per day (429 `rate_limited`, `Retry-After`).
            One sync per user at a time (all instances): a concurrent one is 429 `sync_in_progress` with
            `Retry-After`; nothing of it is applied and no operation budget is spent, retry it unchanged. A run
            records at most 5000 events per participant and 50000 in all; past that every operation of that
            participant (or on that run) except complete/abandon is `limit_exceeded` with `limit: runEvents`.
            A noop `set_state` records nothing. `dependency_failed` is not stored: a retry is processed again.
            When the cursor lags (catch-up budget spent) the operations are applied and the response carries no
            changes, the same cursor and `hasMore: true`.
            MD,
    )]
    #[OA\Parameter(name: 'X-Client-Version', in: 'header', required: false, description: 'MAJOR.MINOR.PATCH of the client.', schema: new OA\Schema(type: 'string'))]
    #[OA\RequestBody(required: true, content: new OA\JsonContent(ref: new Model(type: ChecklistSyncRequestView::class)))]
    #[OA\Response(response: 200, description: 'Per-operation results, then a page of changes from the cursor.', content: new OA\JsonContent(ref: new Model(type: ChecklistSyncResponseView::class)))]
    #[ProblemResponse(400, '`code: invalid_cursor`.')]
    #[ProblemResponse(413)]
    #[ProblemResponse(422, '`code: batch_invalid` or `batch_too_large`: split the batch.')]
    #[ProblemResponse(426, '`code: client_outdated`, `minClientVersion`.')]
    #[ProblemResponse(429, '`code: rate_limited` (requests, operations per minute or per day) or `sync_in_progress` (another sync of the same user is running; nothing applied). Both carry `Retry-After` (seconds): wait at least that long, then retry the same batch.')]
    public function sync(Request $request): JsonResponse
    {
        $this->clientVersion->assertSupported($request);
        $user = $this->jwtUser();
        $instanceId = $this->instanceId($request);
        $this->limiter->consume(ChecklistRateLimiter::SYNC, $user->getUserId(), $instanceId);
        $this->participants->rememberActor($user, $instanceId);

        return $this->json($this->sync->sync((string) $request->getContent(), $user->getUserId(), $instanceId, $user->getPermissions()));
    }

    #[Route('/changes', name: 'changes', methods: ['GET'])]
    #[OA\Get(summary: 'Changes since a cursor (offline sync)', description: 'Requires `checklists.view`. Filtered by the CURRENT access of the user; a revoked recipient gets `access_revoked {templateId}` only. A page holds ≤ `limit` (≤ 500) records and ≤ 1 MiB and reads ≤ 5000 log rows: a page may be empty with `hasMore: true` and a cursor that moved on. Without a cursor: full download (≤ 60 per hour). A cursor more than 5000 rows behind is a catch-up (≤ 30 per 10 minutes, then 429); more than 100000 rows behind: `resetRequired`. Requires `X-Client-Version` (426 `client_outdated`).')]
    #[OA\Parameter(name: 'cursor', in: 'query', required: false, schema: new OA\Schema(type: 'string'))]
    #[OA\Parameter(name: 'limit', in: 'query', required: false, schema: new OA\Schema(type: 'integer', maximum: 500, minimum: 1))]
    #[OA\Parameter(name: 'X-Client-Version', in: 'header', required: false, schema: new OA\Schema(type: 'string'))]
    #[OA\Response(response: 200, description: 'A page of changes.', content: new OA\JsonContent(ref: new Model(type: ChecklistChangesView::class)))]
    #[ProblemResponse(400, '`code: invalid_cursor`.')]
    #[ProblemResponse(426, '`code: client_outdated`.')]
    #[ProblemResponse(429)]
    public function changes(Request $request): JsonResponse
    {
        $this->clientVersion->assertSupported($request);
        $user = $this->jwtUser();
        $instanceId = $this->instanceId($request);
        $this->limiter->consume(ChecklistRateLimiter::CHANGES, $user->getUserId(), $instanceId);
        $cursor = $request->query->get('cursor');
        $state = $this->feed->decode(is_string($cursor) ? $cursor : null, $user->getUserId(), $instanceId);
        if ($state === null) {
            $this->limiter->consume(ChecklistRateLimiter::RESET, $user->getUserId(), $instanceId);
        } elseif ($this->feed->isCatchUp($state, $instanceId)) {
            $this->limiter->consume(ChecklistRateLimiter::CATCH_UP, $user->getUserId(), $instanceId); // C-SEC-02
        }
        $limit = $request->query->getInt('limit', ChangeFeed::MAX_LIMIT);

        return $this->json($this->feed->page($user->getUserId(), $instanceId, $state, $limit));
    }

    #[Route('/templates', name: 'templates', methods: ['GET'])]
    #[OA\Get(summary: 'Templates owned by or shared with the user', description: 'Requires `checklists.view`. With summary counters (UX A4). `?trash=1` lists the owner\'s trash (K6, paginated).')]
    #[OA\Parameter(name: 'trash', in: 'query', required: false, schema: new OA\Schema(type: 'boolean'))]
    #[PageQuery]
    #[PerPageQuery]
    #[ListResponse(ChecklistTemplateView::class, 'Templates.')]
    public function templates(Request $request): JsonResponse
    {
        $userId = $this->jwtUser()->getUserId();
        $instanceId = $this->instanceId($request);
        if ($request->query->getBoolean('trash')) {
            return $this->json($this->checklists->templateTrash($userId, $instanceId, PageRequest::fromRequest($request)));
        }

        $rows = $this->checklists->templates($userId, $instanceId);
        $page = PageRequest::fromQuery($request);
        if ($page === null) {
            return $this->json($this->checklists->templateSummaries($instanceId, $rows, $userId));
        }

        return $this->json($page->envelope(
            $this->checklists->templateSummaries($instanceId, array_slice($rows, $page->offset(), $page->perPage), $userId),
            count($rows),
        ));
    }

    #[Route('/templates/{id}', name: 'template', requirements: ['id' => self::ID], methods: ['GET'])]
    #[OA\Get(summary: 'A template with its sections and items', description: 'Requires `checklists.view` and access. `ETag` = version.')]
    #[OA\Response(response: 200, description: 'Template.', content: new OA\JsonContent(ref: new Model(type: ChecklistTemplateDetailView::class)))]
    #[ProblemResponse(404)]
    public function template(string $id, Request $request): JsonResponse
    {
        $view = $this->checklists->template($id, $this->jwtUser()->getUserId(), $this->instanceId($request));

        return $this->withVersion($this->json($view), $view);
    }

    #[Route('/templates/{id}/share', name: 'share', requirements: ['id' => self::ID], methods: ['POST'])]
    #[OA\Post(summary: 'Share a template (and all its runs) with a user', description: 'Requires `checklists.manage`; owner only. The recipient must be an active user of this instance (auth-service): otherwise 422 `share_target_invalid`. At most 50 recipients (422 `limit_exceeded`, `limit: recipients`). Publishes `ResourceShared` only for a new recipient; sharing again is a no-op (200). Online only.')]
    #[OA\Response(response: 200, description: 'Shared.', content: new OA\JsonContent(ref: new Model(type: ChecklistTemplateDetailView::class)))]
    #[ProblemResponse(404)]
    #[ProblemResponse(422, 'Validation failed, `share_target_invalid` or `limit_exceeded`.')]
    #[ProblemResponse(429)]
    #[ProblemResponse(503, '`code: auth_unavailable`, nothing was shared.')]
    public function share(string $id, Request $request, #[MapRequestPayload] ShareInput $input): JsonResponse
    {
        $this->limiter->consume(ChecklistRateLimiter::SHARE, $this->jwtUser()->getUserId(), $this->instanceId($request));

        return $this->json($this->checklists->share($id, (string) $input->userId, $this->jwtUser()->getUserId(), $this->instanceId($request)));
    }

    #[Route('/templates/{id}/share/{userId}', name: 'unshare', requirements: ['id' => self::ID, 'userId' => self::USER_ID], methods: ['DELETE'])]
    #[OA\Delete(summary: 'Stop sharing a template', description: 'Requires `checklists.manage`; owner only. The former recipient gets `access_revoked` in the change feed.')]
    #[OA\Response(response: 200, description: 'Unshared.', content: new OA\JsonContent(ref: new Model(type: ChecklistTemplateDetailView::class)))]
    #[ProblemResponse(404)]
    public function unshare(string $id, string $userId, Request $request): JsonResponse
    {
        return $this->json($this->checklists->unshare($id, $userId, $this->jwtUser()->getUserId(), $this->instanceId($request)));
    }

    #[Route('/templates/{id}/restore', name: 'template_restore', requirements: ['id' => self::ID], methods: ['POST'])]
    #[OA\Post(summary: 'Restore a template from the trash (K6)', description: 'Requires `checklists.manage`; owner only; 404 when it is not in the trash.')]
    #[OA\Response(response: 200, description: 'Restored.', content: new OA\JsonContent(ref: new Model(type: ChecklistTemplateDetailView::class)))]
    #[ProblemResponse(404)]
    public function restoreTemplate(string $id, Request $request): JsonResponse
    {
        return $this->json($this->checklists->restoreTemplate($id, $this->jwtUser()->getUserId(), $this->instanceId($request)));
    }

    #[Route('/runs', name: 'runs', methods: ['GET'])]
    #[OA\Get(summary: 'Runs (history), newest first', description: 'Requires `checklists.view`. Always paginated (K3). `?trash=1`: runs in the trash this user may restore, with `templateTitle` (UX A10).')]
    #[OA\Parameter(name: 'templateId', in: 'query', required: false, schema: new OA\Schema(type: 'string', format: 'uuid'))]
    #[OA\Parameter(name: 'status', in: 'query', required: false, schema: new OA\Schema(type: 'string', enum: ['in_progress', 'completed', 'abandoned']))]
    #[OA\Parameter(name: 'trash', in: 'query', required: false, schema: new OA\Schema(type: 'boolean'))]
    #[PageQuery]
    #[PerPageQuery]
    #[ListResponse(ChecklistRunView::class, 'Runs.')]
    #[ProblemResponse(422)]
    public function runs(Request $request): JsonResponse
    {
        $templateId = $request->query->get('templateId');
        if ($templateId !== null && (!is_string($templateId) || preg_match('/^' . self::ID . '\z/', $templateId) !== 1)) {
            throw ProblemHttpException::invalidField('templateId', 'Must be a lower-case UUID v7.', 'validation_failed');
        }
        $status = $request->query->get('status');
        if ($status !== null && !in_array($status, ['in_progress', 'completed', 'abandoned'], true)) {
            throw ProblemHttpException::invalidField('status', 'Must be in_progress, completed or abandoned.', 'validation_failed');
        }

        return $this->json($this->checklists->runs(
            $this->jwtUser()->getUserId(),
            $this->instanceId($request),
            $templateId,
            $status,
            $request->query->getBoolean('trash'),
            PageRequest::fromRequest($request),
        ));
    }

    #[Route('/runs/{id}', name: 'run', requirements: ['id' => self::ID], methods: ['GET'])]
    #[OA\Get(summary: 'A run with its items', description: 'Requires `checklists.view` and access.')]
    #[OA\Response(response: 200, description: 'Run.', content: new OA\JsonContent(ref: new Model(type: ChecklistRunDetailView::class)))]
    #[ProblemResponse(404)]
    public function run(string $id, Request $request): JsonResponse
    {
        $view = $this->checklists->run($id, $this->jwtUser()->getUserId(), $this->instanceId($request));

        return $this->withVersion($this->json($view), $view);
    }

    #[Route('/runs/{id}/events', name: 'run_events', requirements: ['id' => self::ID], methods: ['GET'])]
    #[OA\Get(summary: 'Event log of a run (who changed what, server time)', description: 'Requires `checklists.view` and access. Paginated (K3), oldest first.')]
    #[PageQuery]
    #[PerPageQuery]
    #[ListResponse(ChecklistRunEventView::class, 'Events.')]
    #[ProblemResponse(404)]
    public function runEvents(string $id, Request $request): JsonResponse
    {
        return $this->json($this->checklists->runEvents($id, $this->jwtUser()->getUserId(), $this->instanceId($request), PageRequest::fromRequest($request)));
    }

    #[Route('/runs/{id}/restore', name: 'run_restore', requirements: ['id' => self::ID], methods: ['POST'])]
    #[OA\Post(summary: 'Restore a run from the trash (K6)', description: 'Requires `checklists.manage`; the starter with current access or the template owner; 404 otherwise.')]
    #[OA\Response(response: 200, description: 'Restored.', content: new OA\JsonContent(ref: new Model(type: ChecklistRunDetailView::class)))]
    #[ProblemResponse(404)]
    public function restoreRun(string $id, Request $request): JsonResponse
    {
        return $this->json($this->checklists->restoreRun($id, $this->jwtUser()->getUserId(), $this->instanceId($request)));
    }

    private function jwtUser(): JwtUser
    {
        $user = $this->getUser();
        if (!$user instanceof JwtUser) {
            throw $this->createAccessDeniedException();
        }

        return $user;
    }

    private function instanceId(Request $request): string
    {
        $instanceId = $request->attributes->get(InstanceRequestListener::ATTRIBUTE);
        if (!is_string($instanceId) || $instanceId === '') {
            throw new ProblemHttpException(400, 'X-Instance-Id is required.', InstanceRequestListener::CODE_INSTANCE_REQUIRED);
        }

        return $instanceId;
    }

    /** @param array<string, mixed> $view */
    private function withVersion(JsonResponse $response, array $view): JsonResponse
    {
        $response->setEtag((string) $view['version'], true);

        return $response;
    }
}
