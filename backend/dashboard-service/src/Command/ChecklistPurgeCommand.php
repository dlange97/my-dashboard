<?php

declare(strict_types=1);

namespace App\Command;

use App\Checklist\ChangeLog;
use App\Checklist\ChecklistStore;
use Doctrine\DBAL\Connection;
use MyDashboard\Shared\Command\AbstractPurgeTrashCommand;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Input\InputInterface;
use Symfony\Component\Console\Input\InputOption;
use Symfony\Component\Console\Output\OutputInterface;
use Symfony\Component\Console\Style\SymfonyStyle;

/**
 * Checklist maintenance (C0 2.5/4.6, SR-C17), one instance at a time (SR-C4):
 * - runs in the trash longer than --older-than are deleted (with their items and events), with tombstones;
 * - templates in the trash longer than --older-than are deleted; their runs stay with `template_id = NULL` and the
 *   participants frozen on the run, former participants get `purged` and the runs are announced again under their
 *   own root;
 * - change log and sync idempotency rows older than --retention-days are deleted (`purged_through_seq` moves, older
 *   cursors get `resetRequired`).
 *
 * C-SEC-L7: lock order as in the sync (template → run → change counter): every trashed entity is locked and checked
 * again (it may have been restored meanwhile) before the change counter is touched. The log and the idempotency rows
 * go in batches of BATCH without any transaction, so no sync of the instance waits for a long DELETE: the horizon
 * moves first (readers below it already get `resetRequired`), then the rows are deleted.
 */
#[AsCommand(name: 'app:checklists:purge', description: 'Purges the checklist trash (K6) and the change log / sync idempotency older than 90 days.')]
final class ChecklistPurgeCommand extends Command
{
    public const BATCH = 5000;

    public function __construct(
        private readonly Connection $db,
        private readonly ChangeLog $log,
    ) {
        parent::__construct();
    }

    protected function configure(): void
    {
        $this
            ->addOption('older-than', null, InputOption::VALUE_REQUIRED, 'Trash age in days ("30d") or hours ("12h")', '30d')
            ->addOption('retention-days', null, InputOption::VALUE_REQUIRED, 'Retention of the change log and sync idempotency (days, ≥ 31)', '90')
            ->addOption('dry-run', null, InputOption::VALUE_NONE, 'Only count');
    }

    protected function execute(InputInterface $input, OutputInterface $output): int
    {
        $io = new SymfonyStyle($input, $output);
        $now = ChecklistStore::now();
        try {
            $cutoff = AbstractPurgeTrashCommand::cutoff((string) $input->getOption('older-than'), $now);
        } catch (\InvalidArgumentException $e) {
            $io->error($e->getMessage());

            return Command::FAILURE;
        }
        $retention = (string) $input->getOption('retention-days');
        // The retention protects 30 days offline (C0 4.6): never shorter than that.
        if (!ctype_digit($retention) || (int) $retention < 31 || (int) $retention > 3650) {
            $io->error('--retention-days must be an integer between 31 and 3650.');

            return Command::FAILURE;
        }
        $logCutoff = ChecklistStore::format($now->modify(sprintf('-%d days', (int) $retention)));
        $trashCutoff = ChecklistStore::format($cutoff);
        $dryRun = (bool) $input->getOption('dry-run');

        $totals = ['runs' => 0, 'templates' => 0, 'changes' => 0, 'syncOps' => 0];
        // The only statement without an instance: the list of instances that have checklist data.
        $instances = $this->db->fetchFirstColumn('SELECT instance_id FROM checklist_change_counter ORDER BY instance_id');
        foreach ($instances as $instanceId) {
            $instanceId = (string) $instanceId;
            $totals['runs'] += $this->purgeRuns($instanceId, $trashCutoff, $now, $dryRun);
            $totals['templates'] += $this->purgeTemplates($instanceId, $trashCutoff, $now, $dryRun);
            [$changes, $ops] = $this->purgeLog($instanceId, $logCutoff, $dryRun);
            $totals['changes'] += $changes;
            $totals['syncOps'] += $ops;
        }

        $io->table(['Item', $dryRun ? 'Would delete' : 'Deleted'], array_map(null, array_keys($totals), array_values($totals)));
        $io->success(sprintf('Checklists purged (trash cutoff %s, log cutoff %s)%s.', $trashCutoff, $logCutoff, $dryRun ? ' [dry-run]' : ''));

        return Command::SUCCESS;
    }

    private function purgeRuns(string $instanceId, string $cutoff, \DateTimeImmutable $now, bool $dryRun): int
    {
        $runs = $this->db->fetchAllAssociative(
            'SELECT id, template_id FROM checklist_run WHERE instance_id = ? AND deleted_at IS NOT NULL AND deleted_at < ? ORDER BY id',
            [$instanceId, $cutoff],
        );
        if ($dryRun) {
            return count($runs);
        }
        foreach ($runs as $run) {
            $this->db->transactional(function () use ($instanceId, $run, $now, $cutoff): void {
                // Lock the run first and check it again: a restore between the listing and now keeps it.
                $locked = $this->db->fetchOne(
                    'SELECT id FROM checklist_run WHERE instance_id = ? AND id = ? AND deleted_at IS NOT NULL AND deleted_at < ? FOR UPDATE',
                    [$instanceId, $run['id'], $cutoff],
                );
                if ($locked === false) {
                    return;
                }
                $itemIds = $this->db->fetchFirstColumn('SELECT id FROM checklist_run_item WHERE instance_id = ? AND run_id = ?', [$instanceId, $run['id']]);
                $rows = array_map(static fn(mixed $id): array => [
                    'kind' => ChangeLog::KIND_DELETE, 'entityType' => 'run_item', 'entityId' => (string) $id,
                    'templateId' => $run['template_id'], 'runId' => (string) $run['id'],
                ], $itemIds);
                $rows[] = ['kind' => ChangeLog::KIND_DELETE, 'entityType' => 'run', 'entityId' => (string) $run['id'], 'templateId' => $run['template_id'], 'runId' => (string) $run['id']];
                $this->log->append($instanceId, $rows, null, $now);
                $this->db->executeStatement('DELETE FROM checklist_run WHERE instance_id = ? AND id = ?', [$instanceId, $run['id']]);
            });
        }

        return count($runs);
    }

    private function purgeTemplates(string $instanceId, string $cutoff, \DateTimeImmutable $now, bool $dryRun): int
    {
        $templates = $this->db->fetchAllAssociative(
            'SELECT id, owner_user_id FROM checklist_template WHERE instance_id = ? AND deleted_at IS NOT NULL AND deleted_at < ? ORDER BY id',
            [$instanceId, $cutoff],
        );
        if ($dryRun) {
            return count($templates);
        }
        foreach ($templates as $template) {
            $this->db->transactional(function () use ($instanceId, $template, $now, $cutoff): void {
                $id = (string) $template['id'];
                // Lock order of the sync: template, its runs, then (in append) the change counter.
                $locked = $this->db->fetchOne(
                    'SELECT id FROM checklist_template WHERE instance_id = ? AND id = ? AND deleted_at IS NOT NULL AND deleted_at < ? FOR UPDATE',
                    [$instanceId, $id, $cutoff],
                );
                if ($locked === false) {
                    return;
                }
                $this->db->fetchFirstColumn('SELECT id FROM checklist_run WHERE instance_id = ? AND template_id = ? ORDER BY id FOR UPDATE', [$instanceId, $id]);
                $participants = array_values(array_unique(array_merge(
                    [(string) $template['owner_user_id']],
                    array_map('strval', $this->db->fetchFirstColumn(
                        'SELECT user_id FROM checklist_template_share WHERE instance_id = ? AND template_id = ? AND revoked_at IS NULL',
                        [$instanceId, $id],
                    )),
                )));
                $runIds = $this->db->fetchFirstColumn(
                    'SELECT id FROM checklist_run WHERE instance_id = ? AND template_id = ? AND deleted_at IS NULL',
                    [$instanceId, $id],
                );
                // C0 2.5: the runs keep their participants and leave the template.
                $this->db->executeStatement(
                    'UPDATE checklist_run SET frozen_participants = ?, template_id = NULL WHERE instance_id = ? AND template_id = ?',
                    [json_encode($participants, JSON_THROW_ON_ERROR), $instanceId, $id],
                );
                $rows = array_map(static fn(string $userId): array => [
                    'kind' => ChangeLog::KIND_PURGED, 'entityType' => 'template', 'entityId' => $id, 'templateId' => $id, 'recipient' => $userId,
                ], $participants);
                foreach ($runIds as $runId) {
                    $rows[] = ['kind' => ChangeLog::KIND_EXPAND, 'entityType' => 'run', 'entityId' => (string) $runId, 'templateId' => null, 'runId' => (string) $runId];
                }
                $this->log->append($instanceId, $rows, null, $now);
                $this->db->executeStatement('DELETE FROM checklist_template WHERE instance_id = ? AND id = ?', [$instanceId, $id]);
            });
        }

        return count($templates);
    }

    /** @return array{0: int, 1: int} */
    private function purgeLog(string $instanceId, string $cutoff, bool $dryRun): array
    {
        $maxSeq = $this->db->fetchOne('SELECT MAX(change_seq) FROM checklist_change WHERE instance_id = ? AND created_at < ?', [$instanceId, $cutoff]);
        $changes = $maxSeq === null || $maxSeq === false ? 0 : (int) $this->db->fetchOne('SELECT COUNT(*) FROM checklist_change WHERE instance_id = ? AND change_seq <= ?', [$instanceId, $maxSeq]);
        $ops = (int) $this->db->fetchOne('SELECT COUNT(*) FROM checklist_sync_op WHERE instance_id = ? AND created_at < ?', [$instanceId, $cutoff]);
        if ($dryRun) {
            return [$changes, $ops];
        }
        if ($changes > 0) {
            // A short transaction moves the horizon; the rows below it are deleted afterwards in batches.
            $this->db->executeStatement(
                'UPDATE checklist_change_counter SET purged_through_seq = GREATEST(purged_through_seq, ?) WHERE instance_id = ?',
                [(int) $maxSeq, $instanceId],
            );
            $this->deleteInBatches('DELETE FROM checklist_change WHERE instance_id = ? AND change_seq <= ? ORDER BY change_seq LIMIT ' . self::BATCH, [$instanceId, (int) $maxSeq]);
        }
        $this->deleteInBatches('DELETE FROM checklist_sync_op WHERE instance_id = ? AND created_at < ? LIMIT ' . self::BATCH, [$instanceId, $cutoff]);

        return [$changes, $ops];
    }

    /** @param list<int|string> $params */
    private function deleteInBatches(string $sql, array $params): void
    {
        do {
            $deleted = $this->db->executeStatement($sql, $params);
        } while ($deleted >= self::BATCH);
    }
}
