<?php

declare(strict_types=1);

namespace App\Service;

use App\Entity\Checklist\ChecklistRun;
use App\Entity\ShoppingList;
use App\Entity\TodoItem;
use App\Repository\ShoppingListRepository;
use Doctrine\DBAL\ArrayParameterType;
use Doctrine\ORM\EntityManagerInterface;
use MyDashboard\Shared\Validation\Violation;
use Symfony\Component\HttpKernel\Exception\AccessDeniedHttpException;

/**
 * A todo may carry one shopping list and one checklist run. Attaching grants nothing: the target keeps its own access
 * rules, and every id in a response is filtered for the caller (unknown, foreign, other-instance and trashed targets
 * all look the same).
 */
final class TodoLinkService
{
    public const PERMISSION_SHOPPING = 'shopping.view';
    public const PERMISSION_CHECKLISTS = 'checklists.view';

    public function __construct(
        private readonly ShoppingListRepository $listRepository,
        private readonly EntityManagerInterface $em,
        private readonly ActorIdResolver $actorIdResolver,
    ) {
    }

    /**
     * The targets attached to `$items` that this user may see, resolved with one query per kind.
     *
     * @param array<TodoItem> $items todos of one instance
     * @param list<string> $permissions
     * @return array{lists: array<int, true>, runs: array<string, true>}
     */
    public function visible(array $items, string $userId, array $permissions): array
    {
        $listIds = [];
        $runIds = [];
        $instanceId = null;
        foreach ($items as $item) {
            $instanceId ??= $item->getInstanceId();
            if ($item->getShoppingListId() !== null) {
                $listIds[] = $item->getShoppingListId();
            }
            if ($item->getChecklistRunId() !== null) {
                $runIds[] = $item->getChecklistRunId();
            }
        }
        $instanceId = (string) $instanceId;

        return [
            'lists' => $this->visibleLists($listIds, $instanceId, $userId, $permissions),
            'runs'  => $this->visibleRuns($runIds, $instanceId, $userId, $permissions),
        ];
    }

    /** @param list<string> $permissions */
    public function attachShoppingList(TodoItem $item, int $listId, string $userId, array $permissions): void
    {
        $this->assertMayChangeShoppingList($item, $userId, $permissions);
        $visible = $this->visibleLists([$listId], (string) $item->getInstanceId(), $userId, $permissions);
        $list = isset($visible[$listId]) ? $this->em->getReference(ShoppingList::class, $listId) : null;
        if ($list === null) {
            throw Violation::exception('shoppingListId', 'Shopping list not found.');
        }

        $item->setShoppingList($list);
        $this->save($item, $userId);
    }

    /** @param list<string> $permissions */
    public function detachShoppingList(TodoItem $item, string $userId, array $permissions): void
    {
        if ($item->getShoppingListId() === null) {
            return;
        }
        $this->assertMayChangeShoppingList($item, $userId, $permissions);
        $item->setShoppingList(null);
        $this->save($item, $userId);
    }

    /** @param list<string> $permissions */
    public function attachChecklistRun(TodoItem $item, string $runId, string $userId, array $permissions): void
    {
        $this->assertMayChangeChecklistRun($item, $userId, $permissions);
        $visible = $this->visibleRuns([$runId], (string) $item->getInstanceId(), $userId, $permissions);
        $run = isset($visible[$runId]) ? $this->em->getReference(ChecklistRun::class, $runId) : null;
        if ($run === null) {
            throw Violation::exception('checklistRunId', 'Checklist not found.');
        }

        $item->setChecklistRun($run);
        $this->save($item, $userId);
    }

    /** @param list<string> $permissions */
    public function detachChecklistRun(TodoItem $item, string $userId, array $permissions): void
    {
        if ($item->getChecklistRunId() === null) {
            return;
        }
        $this->assertMayChangeChecklistRun($item, $userId, $permissions);
        $item->setChecklistRun(null);
        $this->save($item, $userId);
    }

    /**
     * An existing attachment is replaced or removed by the todo owner or by somebody who can see it: a collaborator
     * never overwrites something hidden from them.
     *
     * @param list<string> $permissions
     */
    private function assertMayChangeShoppingList(TodoItem $item, string $userId, array $permissions): void
    {
        $current = $item->getShoppingListId();
        if ($current === null || $item->getOwnerId() === $userId) {
            return;
        }
        if (!isset($this->visibleLists([$current], (string) $item->getInstanceId(), $userId, $permissions)[$current])) {
            throw new AccessDeniedHttpException('Only the task owner can change this attachment.');
        }
    }

    /** @param list<string> $permissions */
    private function assertMayChangeChecklistRun(TodoItem $item, string $userId, array $permissions): void
    {
        $current = $item->getChecklistRunId();
        if ($current === null || $item->getOwnerId() === $userId) {
            return;
        }
        if (!isset($this->visibleRuns([$current], (string) $item->getInstanceId(), $userId, $permissions)[$current])) {
            throw new AccessDeniedHttpException('Only the task owner can change this attachment.');
        }
    }

    /**
     * Owner or shared, this instance, not in the trash (the Doctrine filters apply; the instance is checked again).
     *
     * @param list<int> $ids
     * @param list<string> $permissions
     * @return array<int, true>
     */
    private function visibleLists(array $ids, string $instanceId, string $userId, array $permissions): array
    {
        if ($ids === [] || !in_array(self::PERMISSION_SHOPPING, $permissions, true)) {
            return [];
        }

        $visible = [];
        foreach ($this->listRepository->findBy(['id' => $ids]) as $list) {
            if (
                $list->getInstanceId() === $instanceId
                && !$list->isInTrash()
                && ($list->getOwnerId() === $userId || in_array($userId, $list->getSharedWithUserIds(), true))
            ) {
                $visible[(int) $list->getId()] = true;
            }
        }

        return $visible;
    }

    /**
     * The same rule as reading a run (ChecklistService::accessibleRun): template owner, access to the template, or a
     * frozen participant once the template is purged. A run in the trash is not visible here.
     *
     * @param list<string> $ids
     * @param list<string> $permissions
     * @return array<string, true>
     */
    private function visibleRuns(array $ids, string $instanceId, string $userId, array $permissions): array
    {
        if ($ids === [] || !in_array(self::PERMISSION_CHECKLISTS, $permissions, true)) {
            return [];
        }

        $found = $this->em->getConnection()->fetchFirstColumn(
            'SELECT r.id FROM checklist_run r
             LEFT JOIN checklist_template t ON t.id = r.template_id AND t.instance_id = r.instance_id
             WHERE r.instance_id = ? AND r.id IN (?) AND r.deleted_at IS NULL AND (
                 r.template_owner_user_id = ?
                 OR t.owner_user_id = ?
                 OR EXISTS (SELECT 1 FROM checklist_template_share s WHERE s.instance_id = r.instance_id AND s.template_id = r.template_id AND s.user_id = ? AND s.revoked_at IS NULL)
                 OR (r.template_id IS NULL AND JSON_CONTAINS(r.frozen_participants, JSON_QUOTE(?)))
             )',
            [$instanceId, $ids, $userId, $userId, $userId, $userId],
            [1 => ArrayParameterType::STRING],
        );

        return array_fill_keys(array_map('strval', $found), true);
    }

    private function save(TodoItem $item, string $userId): void
    {
        $item->setUpdatedBy($this->actorIdResolver->resolve($userId));
        $this->em->flush();
    }
}
