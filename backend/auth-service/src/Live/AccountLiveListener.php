<?php

declare(strict_types=1);

namespace App\Live;

use App\Entity\AccessRequest;
use App\Entity\Instance;
use App\Entity\RoleDefinition;
use App\Entity\User;
use App\Repository\UserRepository;
use Doctrine\ORM\Event\OnFlushEventArgs;
use Doctrine\ORM\Event\PostFlushEventArgs;
use Doctrine\ORM\PersistentCollection;
use MyDashboard\Shared\Live\LiveChangeDispatcher;
use MyDashboard\Shared\Live\LiveChangeFactory;
use MyDashboard\Shared\Live\LiveEnvelope;
use MyDashboard\Shared\Live\LiveEvent;
use MyDashboard\Shared\Live\LiveTopic;
use MyDashboard\Shared\Message\LiveChange;
use Psr\Log\LoggerInterface;
use Symfony\Contracts\Service\ResetInterface;

/**
 * L2: account events of auth-service, computed from the unit of work and sent after the commit (SR-L10).
 *
 * - E9  ProfileChanged      name, e-mail, language or dashboard layout of a user        -> `/u/{user}`
 * - E10 PermissionsChanged  the user's roles, or the permissions / slug of a held role -> `/u/{user}`
 * - E11 MembershipChanged   instance added or removed, account status changed          -> `/u/{user}`
 * - E12 UserDeactivated     status became inactive                                       -> `/u/{user}`
 * - E13 InstanceDirectoryChanged  the user list or the access requests of an instance  -> `/i/{i}/perm/{users.view|access-requests}`
 *
 * No field values, names or e-mails leave: only the event and the type (SR-L15). `actorId` is always null for these.
 * K33 enforcement itself (UserDeactivated over Messenger, refusal of old JWTs) does not depend on this push.
 */
final class AccountLiveListener implements ResetInterface
{
    private const PROFILE_FIELDS = ['firstName', 'lastName', 'email', 'language', 'dashboardLayout'];
    private const DIRECTORY_FIELDS = ['firstName', 'lastName', 'email', 'roles', 'status'];

    /** @var array<string, array<string, true>> event value => user ids */
    private array $users = [];
    /** @var array<string, true> instance ids whose user list changed */
    private array $directories = [];
    /** @var array<string, true> instance ids whose access requests changed */
    private array $accessRequests = [];
    /** @var array<string, true> role slugs whose permissions changed */
    private array $roles = [];

    public function __construct(
        private readonly UserRepository $userRepository,
        private readonly LiveChangeFactory $factory,
        private readonly LiveChangeDispatcher $dispatcher,
        private readonly LoggerInterface $logger,
    ) {
    }

    public function onFlush(OnFlushEventArgs $args): void
    {
        try {
            $uow = $args->getObjectManager()->getUnitOfWork();
            foreach ($uow->getScheduledEntityInsertions() as $entity) {
                if ($entity instanceof User) {
                    $this->directory($entity->getInstanceIds());
                } elseif ($entity instanceof AccessRequest) {
                    $this->accessRequests[$entity->getInstanceId()] = true;
                }
            }
            foreach ($uow->getScheduledEntityUpdates() as $entity) {
                $changes = $uow->getEntityChangeSet($entity);
                if ($entity instanceof User) {
                    $this->userUpdated($entity, $changes);
                } elseif ($entity instanceof AccessRequest) {
                    $this->accessRequests[$entity->getInstanceId()] = true;
                } elseif ($entity instanceof RoleDefinition && (isset($changes['permissions']) || isset($changes['slug']))) {
                    $this->roles[$entity->getSlug()] = true;
                    if (isset($changes['slug']) && is_string($changes['slug'][0])) {
                        $this->roles[$changes['slug'][0]] = true;
                    }
                }
            }
            foreach ($uow->getScheduledEntityDeletions() as $entity) {
                if ($entity instanceof User) {
                    $this->directory($entity->getInstanceIds());
                } elseif ($entity instanceof AccessRequest) {
                    $this->accessRequests[$entity->getInstanceId()] = true;
                }
            }
            foreach ($uow->getScheduledCollectionUpdates() as $collection) {
                $this->membershipChanged($collection);
            }
            foreach ($uow->getScheduledCollectionDeletions() as $collection) {
                $this->membershipChanged($collection);
            }
        } catch (\Throwable $e) {
            // Never break the write (SR-L13): the events are only hints.
            $this->logger->warning('live_change_build_failed', ['event' => 'live_change_build_failed', 'error' => $e::class]);
        }
    }

    public function postFlush(PostFlushEventArgs $args): void
    {
        [$users, $directories, $accessRequests, $roles] = [$this->users, $this->directories, $this->accessRequests, $this->roles];
        $this->reset();
        try {
            foreach (array_keys($roles) as $slug) {
                foreach ($this->userRepository->findIdsByRoleSlug((string) $slug) as $userId) {
                    $users[LiveEvent::PermissionsChanged->value][$userId] = true;
                }
            }

            $changes = [];
            $types = [
                LiveEvent::ProfileChanged->value => LiveEnvelope::TYPE_PROFILE,
                LiveEvent::PermissionsChanged->value => LiveEnvelope::TYPE_PERMISSIONS,
                LiveEvent::MembershipChanged->value => LiveEnvelope::TYPE_MEMBERSHIP,
                LiveEvent::UserDeactivated->value => LiveEnvelope::TYPE_ACCOUNT,
            ];
            foreach ($types as $event => $type) {
                if (isset($users[$event])) {
                    array_push($changes, ...$this->factory->forUsers(LiveEvent::from($event), $type, array_map('strval', array_keys($users[$event]))));
                }
            }
            foreach (array_keys($directories) as $instanceId) {
                array_push($changes, ...$this->factory->forPermission(LiveEnvelope::TYPE_USERS, (string) $instanceId, LiveTopic::PERM_USERS_VIEW));
            }
            foreach (array_keys($accessRequests) as $instanceId) {
                array_push($changes, ...$this->factory->forPermission(LiveEnvelope::TYPE_ACCESS_REQUESTS, (string) $instanceId, LiveTopic::PERM_ACCESS_REQUESTS));
            }
            /** @var list<LiveChange> $changes */
            $this->dispatcher->queue($changes);
        } catch (\Throwable $e) {
            $this->logger->warning('live_change_build_failed', ['event' => 'live_change_build_failed', 'error' => $e::class]);
        }
    }

    public function reset(): void
    {
        $this->users = [];
        $this->directories = [];
        $this->accessRequests = [];
        $this->roles = [];
    }

    /** @param array<string, array{0: mixed, 1: mixed}> $changes */
    private function userUpdated(User $user, array $changes): void
    {
        $userId = (string) $user->getId();
        if (array_intersect(self::PROFILE_FIELDS, array_keys($changes)) !== []) {
            $this->users[LiveEvent::ProfileChanged->value][$userId] = true;
        }
        if (isset($changes['roles']) && $this->sorted($changes['roles'][0]) !== $this->sorted($changes['roles'][1])) {
            $this->users[LiveEvent::PermissionsChanged->value][$userId] = true;
        }
        if (isset($changes['status'])) {
            $this->users[LiveEvent::MembershipChanged->value][$userId] = true;
            if ($changes['status'][1] === User::STATUS_INACTIVE) {
                $this->users[LiveEvent::UserDeactivated->value][$userId] = true;
            }
        }
        if (array_intersect(self::DIRECTORY_FIELDS, array_keys($changes)) !== []) {
            $this->directory($user->getInstanceIds());
        }
    }

    /** @param PersistentCollection<array-key, object> $collection */
    private function membershipChanged(PersistentCollection $collection): void
    {
        $owner = $collection->getOwner();
        if (!$owner instanceof User || $collection->getMapping()->fieldName !== 'instances') {
            return;
        }
        $this->users[LiveEvent::MembershipChanged->value][(string) $owner->getId()] = true;
        $affected = $owner->getInstanceIds();
        foreach (array_merge($collection->getInsertDiff(), $collection->getDeleteDiff(), $collection->getSnapshot()) as $instance) {
            if ($instance instanceof Instance && $instance->getId() !== null) {
                $affected[] = (string) $instance->getId();
            }
        }
        $this->directory($affected);
    }

    /** @param list<string> $instanceIds */
    private function directory(array $instanceIds): void
    {
        foreach ($instanceIds as $instanceId) {
            if ($instanceId !== '') {
                $this->directories[$instanceId] = true;
            }
        }
    }

    /** @return list<string> */
    private function sorted(mixed $roles): array
    {
        $roles = is_array($roles) ? array_map('strval', $roles) : [];
        sort($roles);

        return $roles;
    }
}
