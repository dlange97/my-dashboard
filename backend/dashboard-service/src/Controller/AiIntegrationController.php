<?php

declare(strict_types=1);

namespace App\Controller;

use App\Ai\AiProvider;
use App\Ai\Crypto\AiKeysUnavailableException;
use App\Dto\Input\AiIntegrationInput;
use App\Dto\View\AiIntegrationAuditView;
use App\Dto\View\AiIntegrationListView;
use App\Dto\View\AiIntegrationView;
use App\Service\AiIntegrationService;
use MyDashboard\Shared\EventListener\InstanceRequestListener;
use MyDashboard\Shared\Http\PageRequest;
use MyDashboard\Shared\Http\ProblemJsonResponse;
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
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Attribute\MapRequestPayload;
use Symfony\Component\HttpKernel\Exception\AccessDeniedHttpException;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Routing\Attribute\Route;

/**
 * Settings: API keys of AI vendors per instance (W9). The key is WRITE-ONLY: no endpoint returns it.
 *
 * Authorization is `access_control` in security.yaml (explicit per method, SR-1) AND the check in each action (second
 * layer). The order of errors is 401, 403, then 404/422 (SR-16): the vendor is resolved only after the permission check.
 * Cache-Control, content type, X-Instance-Id and rate limits are enforced by AiIntegrationRequestSubscriber.
 */
#[Route('/dashboard/settings/ai-integrations', name: 'dashboard_ai_integrations_')]
#[OA\Tag(name: 'AI integrations')]
#[InstanceHeader]
#[ProblemResponse(401)]
#[ProblemResponse(403)]
#[ProblemResponse(429)]
class AiIntegrationController extends AbstractController
{
    public function __construct(private readonly AiIntegrationService $service)
    {
    }

    #[Route('', name: 'index', methods: ['GET'])]
    #[OA\Get(summary: 'Status of the AI integrations of the instance', description: 'Requires `settings.view`. Always one entry per provider (Gemini, OpenAI, Anthropic, Tavily, Exa, Brave). The API key is never returned: only `configured`, `keyLast4`, `enabled`, `model`, `updatedAt`. `Cache-Control: no-store`.')]
    #[OA\Response(response: 200, description: 'Status of every vendor.', content: new OA\JsonContent(ref: new Model(type: AiIntegrationListView::class)))]
    public function index(Request $request): JsonResponse
    {
        $this->requirePermission('settings.view');

        return $this->json($this->service->status($this->instanceId($request)));
    }

    #[Route('/audit', name: 'audit', methods: ['GET'])]
    #[OA\Get(summary: 'Audit trail of AI integration changes', description: 'Requires `integrations.manage`. Own instance only, newest first, retained 12 months. Never contains a key.')]
    #[PageQuery]
    #[PerPageQuery]
    #[ListResponse(AiIntegrationAuditView::class, 'Audit rows.')]
    public function audit(Request $request): JsonResponse
    {
        $this->requirePermission('integrations.manage');
        $page = PageRequest::fromRequest($request);
        $result = $this->service->auditPage($this->instanceId($request), $page->perPage, $page->offset());

        return $this->json($page->envelope($result['items'], $result['total']));
    }

    #[Route('/{provider}', name: 'save', methods: ['PUT'])]
    #[OA\Put(summary: 'Create or update the integration of one AI vendor', description: 'Requires `integrations.manage`, `Content-Type: application/json` and `X-Instance-Id`. `apiKey` is write-only and required on creation; empty or absent on update keeps the stored key. 503 when the server has no encryption key (nothing is stored).')]
    #[OA\Parameter(name: 'provider', in: 'path', required: true, schema: new OA\Schema(type: 'string', enum: ['gemini', 'openai', 'anthropic', 'tavily', 'exa', 'brave']))]
    #[OA\Response(response: 200, description: 'Saved (status only, never the key).', content: new OA\JsonContent(ref: new Model(type: AiIntegrationView::class)))]
    #[ProblemResponse(400)]
    #[ProblemResponse(404)]
    #[ProblemResponse(409)]
    #[ProblemResponse(415)]
    #[ProblemResponse(422)]
    #[ProblemResponse(503, 'The server has no encryption key (`ai_integrations_unavailable`).')]
    public function save(Request $request, string $provider, #[MapRequestPayload(serializationContext: ['allow_extra_attributes' => false])] AiIntegrationInput $input = new AiIntegrationInput()): JsonResponse
    {
        $user = $this->requirePermission('integrations.manage');
        $vendor = $this->vendor($provider);

        try {
            $view = $this->service->save($this->instanceId($request), $vendor, $input, $user->getUserId(), $request->getClientIp());
        } catch (AiKeysUnavailableException) {
            return self::unavailable();
        }

        return $this->json($view);
    }

    #[Route('/{provider}', name: 'delete', methods: ['DELETE'])]
    #[OA\Delete(summary: 'Delete the integration of one AI vendor', description: 'Requires `integrations.manage` and `X-Instance-Id`. Physical delete of the stored ciphertext (no trash). Idempotent. Works without the encryption key.')]
    #[OA\Parameter(name: 'provider', in: 'path', required: true, schema: new OA\Schema(type: 'string', enum: ['gemini', 'openai', 'anthropic', 'tavily', 'exa', 'brave']))]
    #[OA\Response(response: 204, description: 'Deleted (or nothing to delete).')]
    #[ProblemResponse(400)]
    #[ProblemResponse(404)]
    public function delete(Request $request, string $provider): JsonResponse
    {
        $user = $this->requirePermission('integrations.manage');
        $vendor = $this->vendor($provider);

        $this->service->delete($this->instanceId($request), $vendor, $user->getUserId(), $request->getClientIp());

        return $this->json(null, Response::HTTP_NO_CONTENT);
    }

    private static function unavailable(): ProblemJsonResponse
    {
        return new ProblemJsonResponse(
            Response::HTTP_SERVICE_UNAVAILABLE,
            'AI integrations are not available on this server.',
            null,
            ['code' => 'ai_integrations_unavailable'],
        );
    }

    private function vendor(string $provider): AiProvider
    {
        return AiProvider::tryFrom($provider) ?? throw new NotFoundHttpException('Unknown AI provider.');
    }

    private function requirePermission(string $permission): JwtUser
    {
        $user = $this->getUser();
        if (!$user instanceof JwtUser || !in_array($permission, $user->getPermissions(), true)) {
            throw new AccessDeniedHttpException('Access denied.');
        }

        return $user;
    }

    /** The VERIFIED instance (InstanceRequestListener checked it against the JWT); never taken from the body. */
    private function instanceId(Request $request): string
    {
        $instanceId = $request->attributes->get(InstanceRequestListener::ATTRIBUTE);
        if (!is_string($instanceId) || $instanceId === '') {
            throw new AccessDeniedHttpException('Access denied.');
        }

        return $instanceId;
    }
}
