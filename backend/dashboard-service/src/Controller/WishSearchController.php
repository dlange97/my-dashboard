<?php

declare(strict_types=1);

namespace App\Controller;

use App\Dto\Input\WishSearchInput;
use App\Service\WishSearch\WishSearchService;
use MyDashboard\Shared\OpenApi\InstanceHeader;
use MyDashboard\Shared\OpenApi\ProblemResponse;
use OpenApi\Attributes as OA;
use Psr\Log\LoggerInterface;
use Symfony\Bundle\FrameworkBundle\Controller\AbstractController;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpKernel\Attribute\MapRequestPayload;
use Symfony\Component\HttpKernel\Exception\HttpException;
use Symfony\Component\Routing\Attribute\Route;
use Symfony\Component\Validator\Exception\ValidationFailedException;

#[Route('/dashboard/wish-search', name: 'dashboard_wish_search_')]
#[OA\Tag(name: 'Wish search')]
#[InstanceHeader]
#[ProblemResponse(401)]
#[ProblemResponse(403)]
class WishSearchController extends AbstractController
{
    public function __construct(
        private readonly WishSearchService $wishSearchService,
        private readonly LoggerInterface $logger,
    ) {
    }

    #[Route('/topics', name: 'topics', methods: ['GET'])]
    #[OA\Get(summary: 'Search topics and provider configuration', description: 'Requires `wish.view`.')]
    #[OA\Response(response: 200, description: 'Topics (key, label, icon, fields) and the active AI provider config.', content: new OA\JsonContent(
        required: ['topics', 'config'],
        properties: [
            new OA\Property(property: 'topics', type: 'array', items: new OA\Items(type: 'object', additionalProperties: true)),
            new OA\Property(property: 'config', type: 'object', additionalProperties: true),
        ],
    ))]
    public function topics(): JsonResponse
    {
        return $this->json([
            'topics' => $this->wishSearchService->topics(),
            'config' => $this->wishSearchService->config(),
        ]);
    }

    #[Route('', name: 'search', methods: ['POST'])]
    #[OA\Post(summary: 'Run an AI-assisted search for a topic', description: 'Requires `wish.view`. Read-only (changes no data).')]
    #[OA\Response(response: 200, description: 'Search result (topic-specific items).', content: new OA\JsonContent(type: 'object', additionalProperties: true))]
    #[ProblemResponse(400)]
    #[ProblemResponse(422)]
    #[ProblemResponse(502, 'The AI provider failed.')]
    public function search(#[MapRequestPayload] WishSearchInput $input): JsonResponse
    {
        try {
            $result = $this->wishSearchService->search(trim((string) $input->topic), $input->criteria ?? [], $input->limit ?? null);
        } catch (ValidationFailedException $exception) {
            throw $exception;
        } catch (\Throwable $exception) {
            $this->logger->error('Wish search failed.', ['exception' => $exception]);

            throw new HttpException(502, 'Wish search failed. Please try again.', $exception);
        }

        return $this->json($result);
    }
}
