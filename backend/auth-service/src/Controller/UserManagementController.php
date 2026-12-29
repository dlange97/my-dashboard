<?php

declare(strict_types=1);

namespace App\Controller;

use App\Dto\Input\RoleAssignInput;
use App\Dto\Input\UserCreateInput;
use App\Dto\Input\UserUpdateInput;
use App\Dto\View\RoleView;
use App\Dto\View\UserListItemView;
use App\Dto\View\UserOptionView;
use App\Dto\View\UserView;
use App\Entity\User;
use App\Entity\UserInvite;
use App\Repository\RoleDefinitionRepository;
use App\Repository\UserRepository;
use App\Security\PermissionService;
use App\Service\InviteService;
use App\Service\NotificationGateway;
use App\Service\PermissionGuard;
use App\Service\UserListingService;
use App\Service\UserManagementService;
use App\Service\UserRegistrationService;
use App\Service\UserSerializer;
use MyDashboard\Shared\EventListener\InstanceRequestListener;
use MyDashboard\Shared\Message\UserInvited;
use MyDashboard\Shared\OpenApi\InstanceHeader;
use MyDashboard\Shared\OpenApi\Pagination;
use MyDashboard\Shared\OpenApi\PageQuery;
use MyDashboard\Shared\OpenApi\PerPageQuery;
use MyDashboard\Shared\OpenApi\ProblemResponse;
use MyDashboard\Shared\Validation\Violation;
use Nelmio\ApiDocBundle\Attribute\Model;
use OpenApi\Attributes as OA;
use Symfony\Bundle\FrameworkBundle\Controller\AbstractController;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\RequestStack;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Attribute\MapRequestPayload;
use Symfony\Component\HttpKernel\Exception\ConflictHttpException;
use Symfony\Component\HttpKernel\Exception\TooManyRequestsHttpException;
use Symfony\Component\RateLimiter\RateLimiterFactoryInterface;
use Symfony\Component\Routing\Attribute\Route;

#[Route('/auth', name: 'auth_manage_')]
#[OA\Tag(name: 'Users')]
#[InstanceHeader]
#[ProblemResponse(401)]
#[ProblemResponse(403)]
class UserManagementController extends AbstractController
{
    public function __construct(
        private readonly PermissionGuard $permissionGuard,
        private readonly UserListingService $userListingService,
        private readonly UserRegistrationService $registrationService,
        private readonly UserManagementService $managementService,
        private readonly NotificationGateway $notificationGateway,
        private readonly InviteService $inviteService,
        private readonly UserSerializer $userSerializer,
        private readonly PermissionService $permissionService,
        private readonly UserRepository $userRepository,
        private readonly RoleDefinitionRepository $roleRepo,
        private readonly RequestStack $requestStack,
        #[Autowire(service: 'limiter.invite_resend')]
        private readonly RateLimiterFactoryInterface $inviteResendLimiter,
    ) {
    }

    #[Route('/settings/access', name: 'settings_access', methods: ['GET'])]
    #[OA\Get(summary: 'Roles, permissions and role definitions', description: 'Requires `settings.view`.')]
    #[OA\Response(response: 200, description: 'Access settings.', content: new OA\JsonContent(properties: [
        new OA\Property(property: 'roles', type: 'array', items: new OA\Items(type: 'string')),
        new OA\Property(property: 'permissions', type: 'array', items: new OA\Items(type: 'string')),
        new OA\Property(property: 'rolePermissions', type: 'object', additionalProperties: new OA\AdditionalProperties(type: 'array', items: new OA\Items(type: 'string'))),
        new OA\Property(property: 'roleDefinitions', type: 'array', items: new OA\Items(ref: new Model(type: RoleView::class))),
    ]))]
    public function accessSettings(): JsonResponse
    {
        $this->ensure('settings.view');

        return $this->json([
            'roles'           => $this->permissionService->getSupportedRoles(),
            'permissions'     => $this->permissionService->getAllPermissions(),
            'rolePermissions' => $this->permissionService->getRolePermissionsMap(),
            'roleDefinitions' => array_map(
                fn($r) => [
                    'id'                 => $r->getId(),
                    'name'               => $r->getName(),
                    'slug'               => $r->getSlug(),
                    'permissions'        => $r->getPermissions(),
                    'isSystem'           => $r->isSystem(),
                    'assignedUsersCount' => $this->userRepository->countByRoleSlug($r->getSlug()),
                ],
                $this->roleRepo->findAllOrdered(),
            ),
        ]);
    }

    #[Route('/users', name: 'users_list', methods: ['GET'])]
    #[OA\Get(summary: 'Users of the instance (always paginated)', description: 'Requires `users.view`. Filters `search`, `role` and `status` (W4) combine with AND.')]
    #[OA\Parameter(name: 'search', in: 'query', required: false, description: 'Email or name fragment.', schema: new OA\Schema(type: 'string'))]
    #[OA\Parameter(name: 'role', in: 'query', required: false, description: 'Role slug (W4); unknown slug = 422.', schema: new OA\Schema(type: 'string', example: 'ROLE_ADMIN'))]
    #[OA\Parameter(name: 'status', in: 'query', required: false, description: 'Account status (W4); other values = 422.', schema: new OA\Schema(type: 'string', enum: User::STATUSES))]
    #[PageQuery]
    #[PerPageQuery(10)]
    #[OA\Response(response: 200, description: 'Page of users (envelope K3).', content: new OA\JsonContent(properties: [
        new OA\Property(property: 'items', type: 'array', items: new OA\Items(ref: new Model(type: UserListItemView::class))),
        new OA\Property(property: 'pagination', ref: new Model(type: Pagination::class)),
    ]))]
    #[ProblemResponse(422)]
    public function listUsers(Request $request): JsonResponse
    {
        $this->ensure('users.view');

        $search  = trim((string) $request->query->get('search', ''));
        $page    = max(1, (int) $request->query->get('page', 1));
        $perPage = min(100, max(1, (int) $request->query->get('perPage', 10)));

        return $this->json($this->userListingService->listUsers(
            $search,
            $page,
            $perPage,
            $this->currentInstanceId(),
            $this->roleFilter($request),
            $this->statusFilter($request),
        ));
    }

    #[Route('/users/options', name: 'users_options', methods: ['GET'])]
    #[OA\Get(summary: 'Active users of the instance for pickers (always paginated)')]
    #[OA\Parameter(name: 'search', in: 'query', required: false, schema: new OA\Schema(type: 'string'))]
    #[PageQuery]
    #[PerPageQuery(25)]
    #[OA\Response(response: 200, description: 'Page of active users.', content: new OA\JsonContent(properties: [
        new OA\Property(property: 'items', type: 'array', items: new OA\Items(ref: new Model(type: UserOptionView::class))),
        new OA\Property(property: 'pagination', ref: new Model(type: Pagination::class)),
    ]))]
    public function listUserOptions(Request $request): JsonResponse
    {
        $search  = trim((string) $request->query->get('search', ''));
        $page    = max(1, (int) $request->query->get('page', 1));
        $perPage = min(100, max(1, (int) $request->query->get('perPage', 25)));

        $payload = $this->userListingService->listUsers($search, $page, $perPage, $this->currentInstanceId());
        $items = array_values(array_filter(
            $payload['items'],
            static fn(array $user): bool => ($user['status'] ?? null) === User::STATUS_ACTIVE,
        ));

        return $this->json([
            'items' => array_map(
                static fn(array $user): array => [
                    'id'        => $user['id'],
                    'email'     => $user['email'],
                    'firstName' => $user['firstName'],
                    'lastName'  => $user['lastName'],
                ],
                $items,
            ),
            'pagination' => $payload['pagination'],
        ]);
    }

    #[Route('/users/exists/{id}', name: 'users_exists', requirements: ['id' => '[A-Za-z0-9_-]{1,64}'], methods: ['GET'])]
    #[OA\Get(summary: 'Whether an active user of this instance exists (sharing check)')]
    #[OA\Response(response: 200, description: 'Result. `displayName` only for an existing user (first + last name, null when not set): the same data GET /auth/users/options shows to every member; used as the checklist participant name.', content: new OA\JsonContent(properties: [
        new OA\Property(property: 'exists', type: 'boolean'),
        new OA\Property(property: 'displayName', type: 'string', nullable: true),
    ]))]
    public function userExists(string $id): JsonResponse
    {
        $user = $this->userRepository->findById($id);
        $exists = $user !== null
            && in_array($this->currentInstanceId(), $user->getInstanceIds(), true)
            && $user->getStatus() === User::STATUS_ACTIVE;
        if (!$exists) {
            return $this->json(['exists' => false]);
        }

        $name = trim(trim((string) $user->getFirstName()) . ' ' . trim((string) $user->getLastName()));

        return $this->json(['exists' => true, 'displayName' => $name !== '' ? $name : null]);
    }

    #[Route('/users/{id}', name: 'users_show', methods: ['GET'])]
    #[OA\Get(summary: 'One user of the instance', description: 'Requires `users.view`.')]
    #[OA\Response(response: 200, description: 'User.', content: new OA\JsonContent(ref: new Model(type: UserView::class)))]
    #[ProblemResponse(404)]
    public function showUser(string $id): JsonResponse
    {
        $this->ensure('users.view');

        $user = $this->managementService->findOrFail($id, $this->currentInstanceId());

        return $this->json($this->userSerializer->serialize($user));
    }

    #[Route('/users', name: 'users_create', methods: ['POST'])]
    #[OA\Post(summary: 'Create a user (or invite one)', description: 'Requires `users.create`. With `inviteUser: true` the account is `invited` and UserInvited is published.')]
    #[OA\Response(response: 201, description: 'Created.', content: new OA\JsonContent(properties: [
        new OA\Property(property: 'message', type: 'string'),
        new OA\Property(property: 'inviteRequested', type: 'boolean'),
        new OA\Property(property: 'inviteReference', type: 'string', nullable: true),
        new OA\Property(property: 'inviteNotificationSent', type: 'boolean'),
        new OA\Property(property: 'user', ref: new Model(type: UserView::class)),
    ]))]
    #[ProblemResponse(400)]
    #[ProblemResponse(409)]
    #[ProblemResponse(422)]
    public function createUser(#[MapRequestPayload] UserCreateInput $input): JsonResponse
    {
        $currentUser = $this->ensure('users.create');

        $data = $input->toArray();
        // SEC-01: any role other than the default needs `users.assign_roles` and no more permissions than the actor has.
        $this->permissionGuard->ensureCanGrantRole($currentUser, (string) ($data['role'] ?? PermissionService::ROLE_USER));

        $inviteUser = $input->provided('inviteUser') && $input->inviteUser === true;
        $inviteNotificationSent = false;
        $inviteReference = null;

        if ($inviteUser) {
            $user   = $this->registrationService->createInvitedUser($data);
            $invite = $this->inviteService->createInvite($user);
            $inviteReference = $invite['invite']->getReference();
            $inviteNotificationSent = $this->sendInvitation($user, $invite, $currentUser);
        } else {
            $user = $this->registrationService->createUser($data);
        }

        return $this->json([
            'message' => 'User created successfully.',
            'inviteRequested' => $inviteUser,
            'inviteReference' => $inviteReference,
            'inviteNotificationSent' => $inviteNotificationSent,
            'user'    => $this->userSerializer->serialize($user),
        ], Response::HTTP_CREATED);
    }

    /**
     * W4: "resend invitation". Previous links stop working; UserInvited is published again.
     * Limited per invited user (limiter `invite_resend`).
     */
    #[Route('/users/{id}/invite/resend', name: 'users_invite_resend', methods: ['POST'])]
    #[OA\Post(summary: 'Resend the invitation (W4)', description: 'Requires `users.create`. Only for accounts with status `invited` (otherwise 409). Revokes previous invitation links and publishes UserInvited again. Limited to 3 per hour per user (429 with `code: rate_limited`).')]
    #[OA\Response(response: 202, description: 'Invitation issued again.', content: new OA\JsonContent(properties: [
        new OA\Property(property: 'message', type: 'string'),
        new OA\Property(property: 'inviteReference', type: 'string'),
        new OA\Property(property: 'inviteNotificationSent', type: 'boolean'),
    ]))]
    #[ProblemResponse(404)]
    #[ProblemResponse(409)]
    #[ProblemResponse(429)]
    public function resendInvite(string $id): JsonResponse
    {
        $currentUser = $this->ensure('users.create');
        $user = $this->managementService->findOrFail($id, $this->currentInstanceId());

        if ($user->getStatus() !== User::STATUS_INVITED) {
            throw new ConflictHttpException('Only invited users that have not accepted the invitation can get it again.');
        }

        $limit = $this->inviteResendLimiter->create((string) $user->getId())->consume();
        if (!$limit->isAccepted()) {
            $retryAfter = max(0, $limit->getRetryAfter()->getTimestamp() - time());
            throw new TooManyRequestsHttpException($retryAfter, 'The invitation was resent too many times. Try again later.');
        }

        $invite = $this->inviteService->reissueInvite($user);

        return $this->json([
            'message' => 'Invitation sent again.',
            'inviteReference' => $invite['invite']->getReference(),
            'inviteNotificationSent' => $this->sendInvitation($user, $invite, $currentUser),
        ], Response::HTTP_ACCEPTED);
    }

    #[Route('/users/{id}/role', name: 'users_assign_role', methods: ['PATCH'])]
    #[OA\Patch(summary: 'Assign a role', description: 'Requires `users.assign_roles`.')]
    #[OA\Response(response: 200, description: 'Role assigned.', content: new OA\JsonContent(properties: [
        new OA\Property(property: 'message', type: 'string'),
        new OA\Property(property: 'user', properties: [
            new OA\Property(property: 'id', type: 'string'),
            new OA\Property(property: 'email', type: 'string'),
            new OA\Property(property: 'roles', type: 'array', items: new OA\Items(type: 'string')),
            new OA\Property(property: 'status', type: 'string'),
            new OA\Property(property: 'permissions', type: 'array', items: new OA\Items(type: 'string')),
        ], type: 'object'),
    ]))]
    #[ProblemResponse(400)]
    #[ProblemResponse(404)]
    #[ProblemResponse(422)]
    public function assignRole(string $id, #[MapRequestPayload] RoleAssignInput $input): JsonResponse
    {
        $currentUser = $this->ensure('users.assign_roles');

        $user = $this->managementService->findOrFail($id, $this->currentInstanceId());
        $this->permissionGuard->ensureCanManageUser($currentUser, $user);
        $this->permissionGuard->ensureCanGrantRole($currentUser, (string) $input->role);
        $this->managementService->assignRole($user, (string) $input->role);

        return $this->json([
            'message' => 'Role assigned successfully.',
            'user'    => [
                'id'          => $user->getId(),
                'email'       => $user->getEmail(),
                'roles'       => $user->getRoles(),
                'status'      => $user->getStatus(),
                'permissions' => $this->permissionService->getPermissionsForUser($user),
            ],
        ]);
    }

    #[Route('/users/{id}', name: 'users_update', methods: ['PATCH'])]
    #[OA\Patch(summary: 'Update a user (only sent fields)', description: 'Requires `users.assign_roles`.')]
    #[OA\Response(response: 200, description: 'Updated.', content: new OA\JsonContent(properties: [
        new OA\Property(property: 'message', type: 'string'),
        new OA\Property(property: 'user', ref: new Model(type: UserView::class)),
    ]))]
    #[ProblemResponse(400)]
    #[ProblemResponse(404)]
    #[ProblemResponse(409)]
    #[ProblemResponse(422)]
    public function updateUser(string $id, #[MapRequestPayload] UserUpdateInput $input = new UserUpdateInput()): JsonResponse
    {
        $currentUser = $this->ensure('users.assign_roles');

        $user = $this->managementService->findOrFail($id, $this->currentInstanceId());
        $data = $input->toArray();
        $this->permissionGuard->ensureCanManageUser($currentUser, $user);
        if (isset($data['role'])) {
            $this->permissionGuard->ensureCanGrantRole($currentUser, (string) $data['role']);
        }
        $this->managementService->updateUser($user, $data);

        return $this->json([
            'message' => 'User updated successfully.',
            'user'    => $this->userSerializer->serialize($user),
        ]);
    }

    #[Route('/users/{id}', name: 'users_delete', methods: ['DELETE'])]
    #[OA\Delete(summary: 'Deactivate a user (soft delete)', description: 'Requires `users.assign_roles`. Own account = 409.')]
    #[OA\Response(response: 204, description: 'Deactivated.')]
    #[ProblemResponse(404)]
    #[ProblemResponse(409)]
    public function softDeleteUser(string $id): JsonResponse
    {
        $currentUser = $this->ensure('users.assign_roles');

        $user = $this->managementService->findOrFail($id, $this->currentInstanceId());
        $this->permissionGuard->ensureCanManageUser($currentUser, $user);
        $this->managementService->softDelete($user, $currentUser);

        return $this->json(null, Response::HTTP_NO_CONTENT);
    }

    private function ensure(string $permission): User
    {
        /** @var User $currentUser */
        $currentUser = $this->getUser();
        $this->permissionGuard->ensure($currentUser, $permission);

        return $currentUser;
    }

    /** @param array{invite: UserInvite, rawToken: string, link: string} $invite */
    private function sendInvitation(User $user, array $invite, User $invitedBy): bool
    {
        return $this->notificationGateway->sendUserInvitation(new UserInvited(
            recipientUserId: (string) $user->getId(),
            recipientEmail: (string) $user->getEmail(),
            inviteReference: $invite['invite']->getReference(),
            inviteLink: $invite['link'],
            invitedBy: [
                'userId'    => (string) $invitedBy->getId(),
                'email'     => (string) $invitedBy->getEmail(),
                'firstName' => (string) ($invitedBy->getFirstName() ?? ''),
                'lastName'  => (string) ($invitedBy->getLastName() ?? ''),
            ],
            instanceId: $user->getInstanceId() ?? $this->currentInstanceId(),
        ));
    }

    private function roleFilter(Request $request): ?string
    {
        $role = trim((string) $request->query->get('role', ''));
        if ($role === '') {
            return null;
        }

        if (!$this->permissionService->isRoleSupported($role)) {
            throw Violation::exception('role', 'Unsupported role.', $role);
        }

        return $role;
    }

    private function statusFilter(Request $request): ?string
    {
        $status = trim((string) $request->query->get('status', ''));
        if ($status === '') {
            return null;
        }

        if (!in_array($status, User::STATUSES, true)) {
            throw Violation::exception('status', sprintf('Status must be one of: %s.', implode(', ', User::STATUSES)), $status);
        }

        return $status;
    }

    /**
     * Instance verified by InstanceRequestListener against the JWT (K4). Every route of this
     * controller is instance-scoped, so the attribute is always present here.
     */
    private function currentInstanceId(): string
    {
        return (string) $this->requestStack->getMainRequest()?->attributes->get(InstanceRequestListener::ATTRIBUTE, '');
    }
}
