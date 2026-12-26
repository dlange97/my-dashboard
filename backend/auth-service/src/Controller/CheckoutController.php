<?php

declare(strict_types=1);

namespace App\Controller;

use App\Dto\Input\CheckoutInput;
use App\Dto\View\SessionView;
use App\Repository\CheckoutInviteRepository;
use App\Security\Session\AuthSessionService;
use App\Service\CheckoutService;
use MyDashboard\Shared\Http\ProblemJsonResponse;
use MyDashboard\Shared\OpenApi\ProblemResponse;
use Nelmio\ApiDocBundle\Attribute\Model;
use Nelmio\ApiDocBundle\Attribute\Security;
use OpenApi\Attributes as OA;
use Symfony\Bundle\FrameworkBundle\Controller\AbstractController;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Attribute\MapRequestPayload;
use Symfony\Component\Routing\Attribute\Route;

#[Route('/auth/checkout', name: 'auth_checkout_')]
#[OA\Tag(name: 'Checkout')]
#[Security(name: null)]
class CheckoutController extends AbstractController
{
    public function __construct(
        private readonly CheckoutService $checkoutService,
        private readonly CheckoutInviteRepository $checkoutInviteRepository,
        private readonly AuthSessionService $sessions,
    ) {
    }

    #[Route('/{hash}/validate', name: 'validate', methods: ['GET'])]
    #[OA\Get(summary: 'Check a checkout (new instance) link')]
    #[OA\Response(response: 200, description: 'Link usable.', content: new OA\JsonContent(properties: [
        new OA\Property(property: 'valid', type: 'boolean', example: true),
    ]))]
    #[ProblemResponse(404, 'Invalid or used link; the problem also keeps the previous members `valid: false` and `reason`.')]
    public function validate(string $hash): JsonResponse
    {
        $invite = $this->checkoutInviteRepository->findUnusedByHash($hash);

        if ($invite === null) {
            $reason = 'Invalid or already used invite link.';

            return new ProblemJsonResponse(Response::HTTP_NOT_FOUND, $reason, null, ['valid' => false, 'reason' => $reason]);
        }

        return $this->json(['valid' => true]);
    }

    /**
     * Creates the instance and its admin, then starts a session exactly like POST /auth/login:
     * web gets cookies, token clients (`X-Client-Type: mobile` or `desktop`) get `token` and `refresh_token` in the body.
     */
    #[Route('/{hash}', name: 'complete', methods: ['POST'])]
    #[OA\Post(summary: 'Create an instance and its administrator', description: 'Starts a session like POST /auth/login (K1).')]
    #[OA\Response(response: 201, description: 'Instance created; session started.', content: new OA\JsonContent(
        allOf: [new OA\Schema(ref: new Model(type: SessionView::class))],
        properties: [
            new OA\Property(property: 'message', type: 'string'),
            new OA\Property(property: 'instanceId', type: 'string'),
            new OA\Property(property: 'subdomain', type: 'string'),
        ],
    ))]
    #[ProblemResponse(400)]
    #[ProblemResponse(404)]
    #[ProblemResponse(409)]
    #[ProblemResponse(422)]
    public function complete(string $hash, #[MapRequestPayload] CheckoutInput $input, Request $request): JsonResponse
    {
        $invite = $this->checkoutService->findValidInvite($hash);
        $result = $this->checkoutService->completeCheckout($invite, $input->toArray());

        return $this->sessions->createResponse(
            $request,
            $result['user'],
            $this->sessions->start($result['user'], $request),
            [
                'message'    => 'Instance created successfully.',
                'instanceId' => $result['instanceId'],
                'subdomain'  => $result['subdomain'],
            ],
            Response::HTTP_CREATED,
        );
    }
}
