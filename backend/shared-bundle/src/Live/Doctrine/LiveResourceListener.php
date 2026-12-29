<?php

declare(strict_types=1);

namespace MyDashboard\Shared\Live\Doctrine;

use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Event\OnFlushEventArgs;
use Doctrine\ORM\Event\PostFlushEventArgs;
use Doctrine\ORM\UnitOfWork;
use MyDashboard\Shared\Live\LiveChangeDispatcher;
use MyDashboard\Shared\Live\LiveChangeFactory;
use MyDashboard\Shared\Live\LiveEvent;
use MyDashboard\Shared\Live\LiveResource;
use MyDashboard\Shared\Live\LiveResourceMapperInterface;
use MyDashboard\Shared\Live\LiveVersionedInterface;
use Psr\Log\LoggerInterface;
use Symfony\Contracts\Service\ResetInterface;

/**
 * E1-E6 from Doctrine (L2, SR-L10, SR-L17, SR-L18). Register as a Doctrine listener for `onFlush` and `postFlush`.
 *
 * onFlush (inside the flush, before the SQL):
 *  - bumps `version` of every changed aggregate, and of the parent aggregate when a child changes (product -> list);
 *  - remembers what happened: created, updated (content and/or sharing), moved to / restored from trash, purged.
 * postFlush (after Doctrine's own commit; ids of new rows are known):
 *  - recipients AFTER the change: owner + shared; E6 for the users removed from the sharing (list BEFORE the change),
 *    E5 for the added ones, E2 for the remaining participants;
 *  - hands the batch to LiveChangeDispatcher (sent now, or after the outer commit, never on rollback).
 * The version bump is part of the write; everything else is best effort: an error is logged, never thrown.
 */
final class LiveResourceListener implements ResetInterface
{
    private const IGNORED_FIELDS = ['updatedAt', 'version'];

    /** @var list<array{kind: string, entity: object, sharedBefore: list<string>|null, content: bool, purged: ?LiveResource}> */
    private array $pending = [];

    public function __construct(
        private readonly LiveResourceMapperInterface $mapper,
        private readonly LiveChangeFactory $factory,
        private readonly LiveChangeDispatcher $dispatcher,
        private readonly LoggerInterface $logger,
    ) {
    }

    public function onFlush(OnFlushEventArgs $args): void
    {
        $this->pending = [];
        $em = $args->getObjectManager();
        $uow = $em->getUnitOfWork();
        $touchedParents = [];

        foreach ($uow->getScheduledEntityInsertions() as $entity) {
            if ($this->mapper->describe($entity) !== null) {
                $this->pending[] = ['kind' => 'created', 'entity' => $entity, 'sharedBefore' => null, 'content' => true, 'purged' => null];
            } elseif (($parent = $this->mapper->parentOf($entity)) !== null) {
                $touchedParents[spl_object_id($parent)] = $parent;
            }
        }

        foreach ($uow->getScheduledEntityUpdates() as $entity) {
            if ($this->mapper->describe($entity) === null) {
                if (($parent = $this->mapper->parentOf($entity)) !== null) {
                    $touchedParents[spl_object_id($parent)] = $parent;
                }
                continue;
            }
            $changes = $uow->getEntityChangeSet($entity);
            $sharingField = $this->mapper->sharingField($entity);
            $kind = 'updated';
            if (array_key_exists('deletedAt', $changes)) {
                $old = $changes['deletedAt'][0] ?? null;
                $new = $changes['deletedAt'][1] ?? null;
                $kind = $old === null && $new !== null ? 'deleted' : ($old !== null && $new === null ? 'restored' : 'updated');
            }
            $sharedBefore = null;
            if ($sharingField !== null && array_key_exists($sharingField, $changes)) {
                $before = is_array($changes[$sharingField][0]) ? $changes[$sharingField][0] : [];
                $sharedBefore = LiveResource::ids($before);
            }
            $content = array_diff(array_keys($changes), array_merge(self::IGNORED_FIELDS, ['deletedAt'], $sharingField !== null ? [$sharingField] : [])) !== [];
            if ($kind === 'updated' && !$content && $sharedBefore === null) {
                continue;
            }
            $this->bump($em, $uow, $entity);
            unset($touchedParents[spl_object_id($entity)]);
            $this->pending[] = ['kind' => $kind, 'entity' => $entity, 'sharedBefore' => $sharedBefore, 'content' => $content, 'purged' => null];
        }

        foreach ($uow->getScheduledEntityDeletions() as $entity) {
            $resource = $this->safeDescribe($entity);
            if ($resource !== null) {
                // Hard delete (purge from the trash): the id is gone after the flush, keep the description now.
                $this->pending[] = ['kind' => 'purged', 'entity' => $entity, 'sharedBefore' => null, 'content' => false, 'purged' => $resource];
                unset($touchedParents[spl_object_id($entity)]);
            } elseif (($parent = $this->mapper->parentOf($entity)) !== null && !$uow->isScheduledForDelete($parent)) {
                $touchedParents[spl_object_id($parent)] = $parent;
            }
        }

        foreach ($touchedParents as $parent) {
            if ($uow->isScheduledForInsert($parent) || $uow->isScheduledForDelete($parent)) {
                continue;
            }
            $this->bump($em, $uow, $parent);
            $this->pending[] = ['kind' => 'updated', 'entity' => $parent, 'sharedBefore' => null, 'content' => true, 'purged' => null];
        }
    }

    public function postFlush(PostFlushEventArgs $args): void
    {
        $pending = $this->pending;
        $this->pending = [];
        if ($pending === []) {
            return;
        }

        try {
            $records = [];
            foreach ($pending as $item) {
                $resource = $item['purged'] ?? $this->safeDescribe($item['entity']);
                if ($resource === null || $resource->id === null) {
                    continue;
                }
                $participants = $resource->participants();
                switch ($item['kind']) {
                    case 'created':
                        $records[] = ['event' => LiveEvent::ResourceCreated, 'resource' => $resource, 'recipients' => $participants];
                        break;
                    case 'deleted':
                    case 'purged':
                        $records[] = ['event' => LiveEvent::ResourceDeleted, 'resource' => $resource, 'recipients' => $participants];
                        break;
                    case 'restored':
                        $records[] = ['event' => LiveEvent::ResourceRestored, 'resource' => $resource, 'recipients' => $participants];
                        break;
                    default:
                        $remaining = $participants;
                        if ($item['sharedBefore'] !== null) {
                            $before = LiveResource::ids(array_merge($resource->ownerId !== null ? [$resource->ownerId] : [], $item['sharedBefore']));
                            $added = array_values(array_diff($participants, $before));
                            $removed = array_values(array_diff($before, $participants));
                            if ($added !== []) {
                                $records[] = ['event' => LiveEvent::ResourceAccessGranted, 'resource' => $resource, 'recipients' => $added];
                            }
                            if ($removed !== []) {
                                // SR-L10: only type + id the person already knew; no version, no actor.
                                $revoked = new LiveResource($resource->type, $resource->id, $resource->instanceId, $resource->ownerId);
                                $records[] = ['event' => LiveEvent::ResourceAccessRevoked, 'resource' => $revoked, 'recipients' => $removed];
                            }
                            $remaining = array_values(array_diff($participants, $added));
                        }
                        if ($remaining !== []) {
                            $records[] = ['event' => LiveEvent::ResourceUpdated, 'resource' => $resource, 'recipients' => $remaining];
                        }
                }
            }
            $this->dispatcher->queue($this->factory->forResources($records));
        } catch (\Throwable $e) {
            $this->logger->warning('live_change_build_failed', ['event' => 'live_change_build_failed', 'error' => $e::class]);
        }
    }

    public function reset(): void
    {
        $this->pending = [];
    }

    /** +1 and into this flush (also schedules an unchanged parent for the update). */
    private function bump(EntityManagerInterface $em, UnitOfWork $uow, object $entity): void
    {
        if (!$entity instanceof LiveVersionedInterface || !$uow->isInIdentityMap($entity)) {
            return;
        }
        $entity->bumpVersion();
        $uow->recomputeSingleEntityChangeSet($em->getClassMetadata($entity::class), $entity);
    }

    private function safeDescribe(object $entity): ?LiveResource
    {
        try {
            return $this->mapper->describe($entity);
        } catch (\Throwable $e) {
            $this->logger->warning('live_change_describe_failed', ['event' => 'live_change_describe_failed', 'error' => $e::class]);

            return null;
        }
    }
}
