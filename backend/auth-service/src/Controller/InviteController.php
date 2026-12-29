<?php

declare(strict_types=1);

namespace App\Controller;

use App\Dto\Input\InviteAcceptInput;
use App\Service\InviteService;
use MyDashboard\Shared\Http\ProblemJsonResponse;
use MyDashboard\Shared\OpenApi\ProblemResponse;
use Nelmio\ApiDocBundle\Attribute\Security;
use OpenApi\Attributes as OA;
use Symfony\Bundle\FrameworkBundle\Controller\AbstractController;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Attribute\MapRequestPayload;
use Symfony\Component\Routing\Attribute\Route;

#[Route('/auth/invite', name: 'auth_invite_')]
#[OA\Tag(name: 'Invitations')]
#[Security(name: null)]
class InviteController extends AbstractController
{
    public function __construct(
        private readonly InviteService $inviteService,
    ) {
    }

    #[Route('/{token}/validate', name: 'validate', methods: ['GET'])]
    #[OA\Get(summary: 'Check an invitation link')]
    #[OA\Response(response: 200, description: 'Link usable.', content: new OA\JsonContent(properties: [
        new OA\Property(property: 'valid', type: 'boolean', example: true),
        new OA\Property(property: 'email', type: 'string'),
    ]))]
    #[ProblemResponse(404, 'Invalid, used or expired link; the problem also keeps the previous members `valid: false` and `reason`.')]
    public function validate(string $token): JsonResponse
    {
        $invite = $this->inviteService->findUsableInvite($token);

        if ($invite === null) {
            $reason = 'This invitation link is invalid or has already been used.';

            return new ProblemJsonResponse(Response::HTTP_NOT_FOUND, $reason, null, ['valid' => false, 'reason' => $reason]);
        }

        return $this->json([
            'valid' => true,
            'email' => $invite->getEmail(),
        ]);
    }

    #[Route('/{token}', name: 'accept', methods: ['POST'])]
    #[OA\Post(summary: 'Accept an invitation (set the password)')]
    #[OA\Response(response: 200, description: 'Password set.', content: new OA\JsonContent(properties: [
        new OA\Property(property: 'message', type: 'string'),
    ]))]
    #[ProblemResponse(400)]
    #[ProblemResponse(404)]
    #[ProblemResponse(422)]
    public function accept(string $token, #[MapRequestPayload] InviteAcceptInput $input): JsonResponse
    {
        $this->inviteService->acceptInvite($token, (string) $input->password);

        return $this->json([
            'message' => 'Password set successfully. You can now sign in.',
        ], Response::HTTP_OK);
    }
}
