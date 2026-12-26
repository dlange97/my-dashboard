<?php

declare(strict_types=1);

namespace App\Live;

use App\Entity\User;
use App\Security\PermissionService;
use App\Service\AccessRequestService;
use MyDashboard\Shared\Live\Es256JwtSigner;
use MyDashboard\Shared\Live\LiveTopic;
use Psr\Log\LoggerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\Uid\Uuid;

/**
 * Mercure subscriber token (L2, SR-L01...SR-L05, SR-L21, D-L3).
 *
 * Topics come from the auth database at issue time (the entity loaded for this request), never from JWT claims or a
 * client header: `/u/{user}`, `/i/{instance}/u/{user}` for every instance the user belongs to, and the K34 permission
 * topics `/i/{instance}/perm/users.view` and `/i/{instance}/perm/access-requests` when the user's current role grants
 * them. Grant format of Mercure 1.x: `authorization_details` with `actions: ["subscribe"]` and exact `match` topics
 * only. No `publish`, no `payload`, no e-mail, name or application permissions in the token.
 */
final readonly class SubscriberTokenIssuer
{
    public const AUTHORIZATION_DETAIL_TYPE = 'https://mercure.rocks/authorization-detail';

    public function __construct(
        #[Autowire(service: 'app.live.subscriber_signer')] private Es256JwtSigner $signer,
        private PermissionService $permissions,
        private SubscriberTokenRegistry $registry,
        #[Autowire(service: 'monolog.logger.security')] private LoggerInterface $securityLogger,
        #[Autowire('%env(string:MERCURE_ISSUER)%')] private string $issuer,
        #[Autowire('%env(string:MERCURE_RESOURCE_IDENTIFIER)%')] private string $audience,
        #[Autowire('%env(int:MERCURE_SUBSCRIBER_TOKEN_TTL)%')] private int $ttl,
    ) {
    }

    /** @throws LiveTokenLimitException when the user already holds the maximum of valid tokens (D-L14) */
    public function issue(User $user, ?int $now = null): IssuedSubscriberToken
    {
        $userId = (string) $user->getId();
        if ($this->issuer === '' || $this->audience === '') {
            throw new \LogicException('MERCURE_ISSUER and MERCURE_RESOURCE_IDENTIFIER must be configured.');
        }

        $now ??= time();
        $expiresAt = $now + max(60, min($this->ttl, 600));
        $jti = Uuid::v4()->toRfc4122();
        $topics = $this->topicsFor($user);

        $retryAfter = $this->registry->reserve($userId, $jti, $expiresAt, $now);
        if ($retryAfter !== null) {
            throw new LiveTokenLimitException($retryAfter);
        }

        $token = $this->signer->sign([
            'iss' => $this->issuer,
            'aud' => $this->audience,
            'sub' => $userId,
            'iat' => $now,
            'exp' => $expiresAt,
            'jti' => $jti,
            'authorization_details' => [[
                'type' => self::AUTHORIZATION_DETAIL_TYPE,
                'actions' => ['subscribe'],
                'topics' => array_map(static fn (string $topic): array => ['match' => $topic], $topics),
            ]],
        ]);

        return new IssuedSubscriberToken($token, new \DateTimeImmutable('@' . $expiresAt), $topics);
    }

    /**
     * Order matters when the cap of 16 topics is reached: account topic, then the instance topics, then the
     * permission topics. Anything beyond the cap is left out (logged); the client still has catch-up and polling.
     *
     * @return list<string>
     */
    public function topicsFor(User $user): array
    {
        $userId = (string) $user->getId();
        $instanceIds = array_values(array_filter($user->getInstanceIds(), LiveTopic::isValidId(...)));
        sort($instanceIds);

        $topics = [LiveTopic::user($userId)];
        foreach ($instanceIds as $instanceId) {
            $topics[] = LiveTopic::instanceUser($instanceId, $userId);
        }

        // Roles are global per user, so a permission holds in every instance the user belongs to.
        $usersView = $this->permissions->userHasPermission($user, 'users.view');
        $accessRequests = $this->isAccessRequestAdministrator($user);
        foreach ($instanceIds as $instanceId) {
            if ($usersView) {
                $topics[] = LiveTopic::permission($instanceId, LiveTopic::PERM_USERS_VIEW);
            }
            if ($accessRequests) {
                $topics[] = LiveTopic::permission($instanceId, LiveTopic::PERM_ACCESS_REQUESTS);
            }
        }

        if (count($topics) > LiveTopic::MAX_TOPICS_PER_TOKEN) {
            $this->securityLogger->warning('live_token_topics_truncated', [
                'event' => 'live_token_topics_truncated',
                'topics' => count($topics),
                'kept' => LiveTopic::MAX_TOPICS_PER_TOKEN,
            ]);
            $topics = array_slice($topics, 0, LiveTopic::MAX_TOPICS_PER_TOKEN);
        }

        return $topics;
    }

    /** Same rule as AccessRequestService (who may handle access requests). */
    private function isAccessRequestAdministrator(User $user): bool
    {
        foreach (AccessRequestService::ADMIN_PERMISSIONS as $permission) {
            if ($this->permissions->userHasPermission($user, $permission)) {
                return true;
            }
        }

        return false;
    }
}
