<?php

declare(strict_types=1);

namespace App\Controller;

use App\Dto\Input\TranslationCreateInput;
use App\Dto\Input\TranslationUpdateInput;
use App\Dto\View\TranslationGroupView;
use App\Service\PublicTranslationCatalogue;
use App\Service\TranslationService;
use MyDashboard\Shared\OpenApi\InstanceHeader;
use MyDashboard\Shared\OpenApi\ProblemResponse;
use Nelmio\ApiDocBundle\Attribute\Model;
use Nelmio\ApiDocBundle\Attribute\Security;
use OpenApi\Attributes as OA;
use Symfony\Bundle\FrameworkBundle\Controller\AbstractController;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Attribute\MapRequestPayload;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Routing\Attribute\Route;

#[OA\Tag(name: 'Translations')]
class TranslationController extends AbstractController
{
    /** Browser/CDN cache of the public catalogue; revalidated with ETag afterwards (304). */
    private const PUBLIC_MAX_AGE = 300;

    public function __construct(
        private readonly TranslationService $translationService,
        private readonly PublicTranslationCatalogue $publicCatalogue,
    ) {
    }

    /**
     * Public catalogue for screens shown before login (backlog F2 / UX decision): no JWT, no
     * instance. Only allow-listed key prefixes. ETag + Cache-Control, 304 on If-None-Match.
     */
    #[Route('/translation/public/{locale}', name: 'translation_public', requirements: ['locale' => '[A-Za-z]{2}'], methods: ['GET'])]
    #[OA\Get(
        summary: 'Public translations (before login)',
        description: 'No authentication and no instance. Only keys with an allow-listed prefix (`auth.`, `common.`, `login.`, `setPassword.`, `checkout.`). Cacheable: `ETag` + `Cache-Control: public, max-age=300`; send `If-None-Match` to get 304.',
    )]
    #[Security(name: null)]
    #[OA\Parameter(name: 'locale', in: 'path', required: true, schema: new OA\Schema(type: 'string', example: 'pl'))]
    #[OA\Parameter(name: 'If-None-Match', in: 'header', required: false, description: 'ETag from a previous response.', schema: new OA\Schema(type: 'string'))]
    #[OA\Response(
        response: 200,
        description: 'Flat map key → value.',
        headers: [
            new OA\Header(header: 'ETag', schema: new OA\Schema(type: 'string')),
            new OA\Header(header: 'Cache-Control', schema: new OA\Schema(type: 'string', example: 'max-age=300, public')),
        ],
        content: new OA\JsonContent(type: 'object', additionalProperties: new OA\AdditionalProperties(type: 'string')),
    )]
    #[OA\Response(response: 304, description: 'Not modified (ETag matches).')]
    #[ProblemResponse(404, 'Unsupported locale.')]
    #[ProblemResponse(429)]
    public function publicCatalogue(string $locale, Request $request): Response
    {
        $map = $this->publicCatalogue->forLocale($locale);
        if ($map === null) {
            throw new NotFoundHttpException(sprintf('Unsupported locale "%s".', $locale));
        }

        $response = new JsonResponse($map === [] ? new \stdClass() : $map);
        $response->setEtag(hash('sha256', (string) $response->getContent()));
        $response->setPublic();
        $response->setMaxAge(self::PUBLIC_MAX_AGE);
        $response->isNotModified($request);

        return $response;
    }

    #[Route('/translation/translations', name: 'translation_list', methods: ['GET'])]
    #[OA\Get(summary: 'Translations for a locale', description: 'Authenticated user. Unsupported locales fall back to the default locale.')]
    #[InstanceHeader]
    #[OA\Parameter(name: 'locale', in: 'query', required: false, schema: new OA\Schema(type: 'string', default: 'en'))]
    #[OA\Response(response: 200, description: 'Flat map key → value.', content: new OA\JsonContent(type: 'object', additionalProperties: new OA\AdditionalProperties(type: 'string')))]
    #[ProblemResponse(401)]
    #[ProblemResponse(403)]
    public function list(Request $request): JsonResponse
    {
        return $this->json($this->translationService->getFlatMap($request->query->getString('locale', 'en')));
    }

    #[Route('/translation/admin/translations', name: 'translation_admin_list', methods: ['GET'])]
    #[OA\Get(summary: 'All translation keys with values per locale', description: 'ROLE_ADMIN.')]
    #[InstanceHeader]
    #[OA\Response(response: 200, description: 'Grouped translations.', content: new OA\JsonContent(type: 'array', items: new OA\Items(ref: new Model(type: TranslationGroupView::class))))]
    #[ProblemResponse(401)]
    #[ProblemResponse(403)]
    public function adminList(): JsonResponse
    {
        return $this->json($this->translationService->findAllGrouped());
    }

    #[Route('/translation/admin/translations', name: 'translation_admin_create', methods: ['POST'])]
    #[OA\Post(summary: 'Create a translation key', description: 'Requires `platform.manage` (global resource, SEC-02). A value is required for every supported locale.')]
    #[InstanceHeader]
    #[OA\Response(response: 201, description: 'Created.', content: new OA\JsonContent(ref: new Model(type: TranslationGroupView::class)))]
    #[ProblemResponse(400)]
    #[ProblemResponse(401)]
    #[ProblemResponse(403)]
    #[ProblemResponse(409, 'The key already exists.')]
    #[ProblemResponse(422)]
    public function create(#[MapRequestPayload] TranslationCreateInput $input): JsonResponse
    {
        return $this->json($this->translationService->create($input->toArray()), Response::HTTP_CREATED);
    }

    #[Route('/translation/admin/translations/{key}', name: 'translation_admin_update', methods: ['PUT'])]
    #[OA\Put(summary: 'Update the values of a translation key', description: 'Requires `platform.manage` (global resource, SEC-02). Empty values keep the current text.')]
    #[InstanceHeader]
    #[OA\Response(response: 200, description: 'Updated.', content: new OA\JsonContent(ref: new Model(type: TranslationGroupView::class)))]
    #[ProblemResponse(400)]
    #[ProblemResponse(401)]
    #[ProblemResponse(403)]
    #[ProblemResponse(404)]
    #[ProblemResponse(422)]
    public function update(string $key, #[MapRequestPayload] TranslationUpdateInput $input = new TranslationUpdateInput()): JsonResponse
    {
        return $this->json($this->translationService->update($key, $input->toArray()));
    }

    #[Route('/translation/admin/translations/{key}', name: 'translation_admin_delete', methods: ['DELETE'])]
    #[OA\Delete(summary: 'Delete a translation key (all locales)', description: 'Requires `platform.manage` (global resource, SEC-02).')]
    #[InstanceHeader]
    #[OA\Response(response: 204, description: 'Deleted.')]
    #[ProblemResponse(401)]
    #[ProblemResponse(403)]
    #[ProblemResponse(404)]
    public function delete(string $key): JsonResponse
    {
        $this->translationService->delete($key);

        return $this->json(null, Response::HTTP_NO_CONTENT);
    }
}
